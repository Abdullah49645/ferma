import type { IsoTime, Minutes, SessionId } from '../domain/types';
import { curfewExceptionsFor, rules } from '../rules/rules';
import type { CurfewPeriodId } from '../scheduler/curfew';
import { schedule, type ScheduleInput } from '../scheduler/schedule';
import type { CarPlan, Plan, ScheduleOptions } from '../scheduler/types';

/**
 * Options engine: when a car will not make the next session, what else could the team do?
 * Pure and deterministic like the scheduler it runs. Each option re-runs the scheduler with one change
 * (a borrowed spare, a curfew exception) or applies a rule from the FIA file (spare chassis, skip the
 * session), and reports ready time, headroom, costs and side effects, each with its article.
 */

export type OptionKind = 'current' | 'borrow_spare' | 'curfew_exception' | 'spare_chassis' | 'skip_session';

export interface Cost {
  kind: 'curfew_exception' | 'session_missed' | 'grid' | 'approval' | 'pit_lane_start';
  text: string;
  article?: string;
}

export interface SideEffect {
  text: string;
  article?: string;
}

export interface RepairOption {
  /** Stable id, e.g. "borrow_spare:f-sat-02/floor-fit:pa-041". */
  id: string;
  kind: OptionKind;
  carId: string;
  title: string;
  available: boolean;
  unavailableReason?: string;
  /** The session this option gets the car out for. */
  target: { id: SessionId; start: IsoTime; label: string } | null;
  readyAt: IsoTime | null;
  headroomMin: Minutes | null;
  /** True when the car makes the next session's start with this option. */
  makesNextSession: boolean;
  costs: Cost[];
  sideEffects: SideEffect[];
  /** How the scheduler runs if this option is applied. */
  scheduleOptions: ScheduleOptions;
  recommended: boolean;
}

export interface OptionsInput extends ScheduleInput {
  season: 2026 | 2027 | 2028;
  curfewExceptionsUsed: { RP1: number; RP2: number; RP3: number };
  /** Periods the team already spent an exception on at this event (for the no-consecutive rule). */
  exceptionsUsedThisEvent?: CurfewPeriodId[];
  spareChassisBuildMin: Minutes;
}

const MIN = 60_000;
const ADJACENT: Record<CurfewPeriodId, CurfewPeriodId[]> = { RP1: ['RP2'], RP2: ['RP1', 'RP3'], RP3: ['RP2'] };

export function repairOptions(input: OptionsInput, carId: string, base: ScheduleOptions = {}): RepairOption[] {
  const current = schedule(input, base);
  const car = carOf(current, carId);
  const next = car.nextSession;
  const tz = input.event.trackTimeZone;
  const options: RepairOption[] = [];

  const fromPlan = (plan: Plan): Pick<RepairOption, 'readyAt' | 'headroomMin' | 'makesNextSession'> => {
    const c = carOf(plan, carId);
    return { readyAt: c.readyAt, headroomMin: c.headroomMin, makesNextSession: c.headroomMin !== null && c.headroomMin >= 0 };
  };
  const nextTarget = next ? { id: next.id, start: next.start, label: `${next.id} start` } : null;

  options.push({
    id: 'current',
    kind: 'current',
    carId,
    title: 'Keep the current plan',
    available: true,
    target: nextTarget,
    ...fromPlan(current),
    costs:
      car.headroomMin !== null && car.headroomMin < 0 && next
        ? [{ kind: 'session_missed', text: `Misses the start of ${next.id} by ${-car.headroomMin} min` }]
        : [],
    sideEffects: [],
    scheduleOptions: base,
    recommended: false,
  });

  if (next) {
    options.push(...borrowOptions(input, carId, base, current, nextTarget!, fromPlan, tz));
    options.push(curfewOption(input, carId, base, current, nextTarget!, fromPlan));
    options.push(spareChassisOption(input, carId, base));
    const skip = skipOption(input, carId, base, current, next.id);
    if (skip) options.push(skip);
  }

  // Recommend the cheapest option that makes the next session; ties go to more headroom.
  const best = options
    .filter((o) => o.available && o.makesNextSession)
    .sort((a, b) => a.costs.length - b.costs.length || (b.headroomMin ?? 0) - (a.headroomMin ?? 0) || a.id.localeCompare(b.id))[0];
  if (best) best.recommended = true;

  const rank = (o: RepairOption) => (o.kind === 'current' ? 0 : o.recommended ? 1 : o.available ? 2 : 3);
  return options.sort((a, b) => rank(a) - rank(b) || (b.headroomMin ?? -1e9) - (a.headroomMin ?? -1e9) || a.id.localeCompare(b.id));
}

/** One option per spare-using job where another car's cover spare would arrive sooner. */
function borrowOptions(
  input: OptionsInput,
  carId: string,
  base: ScheduleOptions,
  current: Plan,
  target: NonNullable<RepairOption['target']>,
  fromPlan: (p: Plan) => Pick<RepairOption, 'readyAt' | 'headroomMin' | 'makesNextSession'>,
  tz: string,
): RepairOption[] {
  const used = new Set(current.jobs.flatMap((j) => (j.spare ? [j.spare.partId] : [])));
  const out: RepairOption[] = [];
  for (const job of current.jobs.filter((j) => j.carId === carId && j.spare)) {
    const typeId = input.parts.find((p) => p.id === job.spare!.partId)!.partTypeId;
    const typeName = input.partTypes.find((t) => t.id === typeId)?.name ?? typeId;
    const covers = input.parts
      .filter((p) => p.partTypeId === typeId && !p.installedOnCarId && !used.has(p.id) && p.coverForCarId && p.coverForCarId !== carId)
      .filter((p) => p.availableAt < job.spare!.availableAt)
      .sort((a, b) => a.availableAt.localeCompare(b.availableAt) || a.id.localeCompare(b.id));
    for (const cover of covers) {
      const owner = input.cars.find((c) => c.id === cover.coverForCarId)!;
      const opts: ScheduleOptions = { ...base, spareAssignments: { ...base.spareAssignments, [job.id]: cover.id } };
      const plan = schedule(input, opts);
      const result = fromPlan(plan);
      if (!result.readyAt || result.readyAt >= carOf(current, carId).readyAt) continue;
      // The owner gets cover back from the spare this car no longer uses (or the next free one).
      const freed = input.parts
        .filter((p) => p.partTypeId === typeId && !p.installedOnCarId && p.id !== cover.id && !plan.jobs.some((j) => j.spare?.partId === p.id))
        .filter((p) => p.coverForCarId === null || p.coverForCarId === carId || p.coverForCarId === owner.id)
        .sort((a, b) => a.availableAt.localeCompare(b.availableAt))[0];
      out.push({
        id: `borrow_spare:${job.id}:${cover.id}`,
        kind: 'borrow_spare',
        carId,
        title: `Borrow car ${owner.number}'s spare ${typeName.toLowerCase()}`,
        available: true,
        target,
        ...result,
        costs: [],
        sideEffects: [
          freed
            ? { text: `Car ${owner.number} has no spare ${typeName.toLowerCase()} until ${hhmm(freed.availableAt, tz)} (${freed.serial} ${place(freed.location)} becomes its cover)` }
            : { text: `Car ${owner.number} has no spare ${typeName.toLowerCase()} for the rest of the event` },
        ],
        scheduleOptions: opts,
        recommended: false,
      });
    }
  }
  return out;
}

function curfewOption(
  input: OptionsInput,
  carId: string,
  base: ScheduleOptions,
  current: Plan,
  target: NonNullable<RepairOption['target']>,
  fromPlan: (p: Plan) => Pick<RepairOption, 'readyAt' | 'headroomMin' | 'makesNextSession'>,
): RepairOption {
  const article = rules.curfew.exceptions.article;
  const unavailable = (reason: string): RepairOption => ({
    id: 'curfew_exception',
    kind: 'curfew_exception',
    carId,
    title: 'Spend a curfew exception',
    available: false,
    unavailableReason: reason,
    target,
    readyAt: null,
    headroomMin: null,
    makesNextSession: false,
    costs: [],
    sideEffects: [],
    scheduleOptions: base,
    recommended: false,
  });

  const now = input.now;
  const windows = current.curfewWindows.filter((w) => !w.excepted && w.end > now && w.start < target.start);
  if (!windows.length) return unavailable(`No Restricted Period between now and ${target.id}, so an exception gains nothing.`);
  const waited = new Set(current.jobs.filter((j) => j.carId === carId).flatMap((j) => j.waits.flatMap((w) => (w.kind === 'curfew' ? [w.periodId] : []))));
  const period = windows.map((w) => w.id).find((id) => waited.has(id));
  if (!period) return unavailable('No job on this car waits for the curfew.');

  const allowance = curfewExceptionsFor(input.season)[period];
  const left = allowance - input.curfewExceptionsUsed[period];
  if (left <= 0) return unavailable(`No ${period} exceptions left this season (${allowance} allowed, ${article}).`);
  const adjacent = (input.exceptionsUsedThisEvent ?? []).find((p) => ADJACENT[period].includes(p));
  if (adjacent) return unavailable(`An ${adjacent} exception was already used at this event; exceptions may not be used consecutively (${article}).`);

  const opts: ScheduleOptions = { ...base, curfewExceptions: [...(base.curfewExceptions ?? []), period] };
  return {
    ...unavailable(''),
    id: `curfew_exception:${period}`,
    title: `Spend an ${period} curfew exception`,
    available: true,
    unavailableReason: undefined,
    ...fromPlan(schedule(input, opts)),
    costs: [{ kind: 'curfew_exception', text: `Uses 1 of ${left} ${period} exceptions left this season (counts for the whole team)`, article }],
    sideEffects: [
      { text: `No exception for ${ADJACENT[period].join(' or ')} at this event`, article },
      { text: 'Breaching a Restricted Period without an exception puts both cars in the Pit Lane for the Race', article: rules.curfew.breachPenalty.article },
    ],
    scheduleOptions: opts,
  };
}

/** Spare chassis: a car scrutineered after FP3 starts may not run until the Pit Lane opens for the Race (B3.1.3a). */
function spareChassisOption(input: OptionsInput, carId: string, base: ScheduleOptions): RepairOption {
  const spare = input.event.format === 'standard' ? rules.spareChassis.rules.find((r) => r.id === 'CHASSIS-USE-STANDARD')! : rules.spareChassis.rules.find((r) => r.id === 'CHASSIS-USE-ALTERNATIVE')!;
  const now = input.now;
  const usable = (spare as { usableFrom: { ifScrutineeredAfter: string; usableFrom: string }[] }).usableFrom
    .filter((u) => anchor(input, u.ifScrutineeredAfter) !== null && anchor(input, u.ifScrutineeredAfter)! <= now)
    .map((u) => u.usableFrom)
    .pop();
  const readyAt = new Date(Date.parse(now) + input.spareChassisBuildMin * MIN).toISOString();
  const firstSession = (sessionId: SessionId) => input.event.sessions.find((s) => s.id === sessionId);
  // "<Session>.pitExitOpen": the Pit Lane exit opens 40 min before the start (B5.2.2b).
  let target: RepairOption['target'] = null;
  if (usable) {
    const [sid] = usable.split('.') as [SessionId];
    const s = firstSession(sid);
    if (s) target = { id: sid, start: pitExitOpen(s.start), label: `${sid}: Pit Lane exit opens` };
  } else {
    const nextS = input.event.sessions.filter((s) => s.start > readyAt).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (nextS) target = { id: nextS.id, start: nextS.start, label: `${nextS.id} start` };
  }
  const nextSession = input.event.sessions.filter((s) => s.start > now).sort((a, b) => a.start.localeCompare(b.start))[0];
  const missed = input.event.sessions.filter((s) => s.start > now && target && s.start < target.start);
  const headroomMin = target ? Math.round((Date.parse(target.start) - Date.parse(readyAt)) / MIN) : null;
  const noQuali = rules.spareChassis.rules.find((r) => r.id === 'NO-QUALI-TIME')!;
  const limit = rules.spareChassis.rules.find((r) => r.id === 'CHASSIS-LIMIT')!;
  const rescrut = rules.spareChassis.rules.find((r) => r.id === 'CHASSIS-RESCRUTINEER')!;
  const underPf = rules.spareChassis.rules.find((r) => r.id === 'CHASSIS-UNDER-PF')!;

  return {
    id: 'spare_chassis',
    kind: 'spare_chassis',
    carId,
    title: 'Build up the spare chassis',
    available: target !== null,
    unavailableReason: target ? undefined : 'No session left that the spare chassis could take part in.',
    target,
    readyAt,
    headroomMin,
    makesNextSession: !!target && !!nextSession && target.id === nextSession.id && (headroomMin ?? -1) >= 0,
    costs: [
      ...missed.map((s) => ({ kind: 'session_missed' as const, text: `Misses ${s.id}`, article: spare.article })),
      ...(missed.some((s) => s.id === 'Q') ? [{ kind: 'grid' as const, text: 'No qualifying time: placed by the order of the last session all such drivers took part in', article: noQuali.article }] : []),
      { kind: 'approval', text: 'Technical Delegate must approve the change in writing', article: limit.article },
    ],
    sideEffects: [
      { text: `New scrutineering declaration needed after the survival cell change`, article: rescrut.article },
      ...(missed.some((s) => s.id === 'Q')
        ? [{ text: 'Under parc fermé from the end of Q1: the change is allowed for accident damage, with the same design and suspension set-up', article: underPf.article }]
        : []),
      { text: `Build-up takes about ${duration(input.spareChassisBuildMin)} (team estimate)` },
    ],
    scheduleOptions: base,
    recommended: false,
  };
}

/** Skip the next session and repair for the one after. If the car never leaves the Pit Lane in Q, parc fermé starts at the end of Q1. */
function skipOption(input: OptionsInput, carId: string, base: ScheduleOptions, current: Plan, skipped: SessionId): RepairOption | null {
  const later = input.event.sessions.filter((s) => s.start > input.now).sort((a, b) => a.start.localeCompare(b.start))[1];
  if (!later) return null;
  const car = carOf(current, carId);
  const target = later.id === 'Race' ? { id: later.id, start: pitExitOpen(later.start), label: 'Race: Pit Lane exit opens' } : { id: later.id, start: later.start, label: `${later.id} start` };
  const headroomMin = car.headroomMin === null ? null : Math.round((Date.parse(target.start) - Date.parse(car.readyAt)) / MIN);
  const costs: Cost[] = [{ kind: 'session_missed', text: `Skips ${skipped}` }];
  const sideEffects: SideEffect[] = [];
  if (skipped === 'Q') {
    const noQuali = rules.spareChassis.rules.find((r) => r.id === 'NO-QUALI-TIME')!;
    costs.push({ kind: 'grid', text: 'No qualifying time: placed by the order of the last session all such drivers took part in', article: noQuali.article });
    const pf = rules.parcFerme.start.find((s) => s.id === 'PF-RACE')!;
    const qStart = input.event.sessions.find((s) => s.id === 'Q')!.start;
    const underPf = current.jobs.filter((j) => j.carId === carId && j.end > qStart);
    const needsTd = underPf.filter((j) => j.parcFerme.kind !== 'permitted');
    sideEffects.push({ text: `In parc fermé from the end of Q1 even without running`, article: pf.article });
    if (needsTd.length) {
      const notPermitted = needsTd.filter((j) => j.parcFerme.kind === 'not_permitted');
      costs.push({
        kind: notPermitted.length ? 'pit_lane_start' : 'approval',
        text: notPermitted.length
          ? `${notPermitted.length === 1 ? '1 job running into Q is' : `${notPermitted.length} jobs running into Q are`} not parc fermé work: without Technical Delegate approval the car starts from the Pit Lane`
          : `${needsTd.length === 1 ? '1 job runs' : `${needsTd.length} jobs run`} into Q and need${needsTd.length === 1 ? 's' : ''} Technical Delegate approval under parc fermé (${needsTd.map((j) => j.name.toLowerCase()).join(', ')})`,
        article: notPermitted.length ? rules.parcFerme.breachPenalty[0].article : rules.parcFerme.technicalDelegateApproval.article,
      });
    }
  }
  return {
    id: `skip_session:${skipped}`,
    kind: 'skip_session',
    carId,
    title: `Skip ${skipped}, repair for the ${later.id}`,
    available: car.headroomMin !== null,
    unavailableReason: car.headroomMin === null ? 'The repair cannot be fully scheduled.' : undefined,
    target,
    readyAt: car.readyAt,
    headroomMin,
    makesNextSession: false,
    costs,
    sideEffects,
    scheduleOptions: base,
    recommended: false,
  };
}

function carOf(plan: Plan, carId: string): CarPlan {
  const c = plan.cars.find((x) => x.carId === carId);
  if (!c) throw new Error(`Unknown car ${carId}`);
  return c;
}

function anchor(input: OptionsInput, ref: string): IsoTime | null {
  const [sid, edge] = ref.split('.');
  const s = input.event.sessions.find((x) => x.id === sid);
  if (!s) return null;
  return edge === 'end' ? s.end : s.start;
}

/** Pit Lane exit opens 40 minutes before the start (B5.2.2b; the timetable start stands for the formation lap). */
const pitExitOpen = (start: IsoTime) => new Date(Date.parse(start) + rules.raceMorning.pitExitOpens.offsetMin * MIN).toISOString();
const place = (loc: string) => ({ garage: 'in the garage', truck: 'in the truck', in_transit: 'in transit', factory: 'at the factory' })[loc] ?? loc;
const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);
const hhmm = (t: IsoTime, tz: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(new Date(t));
