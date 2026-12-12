/**
 * Answers for the Rovo agent's actions (and the same tools over rovo:mcp).
 *
 * Every number here comes from the deterministic scheduler and options engine: these functions only pick,
 * re-run and phrase. Rovo reads the result; it never computes a plan. Pure: no Forge imports.
 */
import type { DemoWeekend, IsoTime } from '../domain/types';
import { mergeChoices, optionsFor, teamPlan, type Choices } from '../options/applied';
import type { PlanState } from '../scheduler/replan';
import { schedule } from '../scheduler/schedule';
import type { Plan } from '../scheduler/types';
import { curfewExceptionsFor } from '../rules/rules';
import { buildRulesView } from '../rules/rulesView';

export interface Ctx {
  w: DemoWeekend;
  choices: Choices;
  state: PlanState | null;
}

const SESSION: Record<string, string> = { FP1: 'Practice 1', FP2: 'Practice 2', FP3: 'Practice 3', Q: 'Qualifying', SQ: 'Sprint Qualifying', S: 'Sprint', R: 'Race' };

export const headroomText = (m: number | null) => (m === null ? 'no headroom (a job cannot be scheduled)' : `${m >= 0 ? '+' : '−'}${Math.abs(m)} min`);

function clock(w: DemoWeekend) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: w.event.trackTimeZone, weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return (t: IsoTime) => f.format(new Date(t));
}

function carByNumber(w: DemoWeekend, n: number | string) {
  const num = Number(String(n).replace(/[^0-9]/g, ''));
  const car = w.cars.find((c) => c.number === num);
  if (!car) throw new Error(`There is no car ${n}. Meridian Racing runs cars ${w.cars.map((c) => c.number).join(' and ')}.`);
  return car;
}

const carLine = (ctx: Ctx, plan: Plan, carId: string) => {
  const { w } = ctx;
  const t = clock(w);
  const car = w.cars.find((c) => c.id === carId)!;
  const p = plan.cars.find((c) => c.carId === carId)!;
  const names = (ids: string[]) => ids.map((id) => plan.jobs.find((j) => j.id === id)?.name ?? id);
  return {
    car: car.number,
    headroom: headroomText(p.headroomMin),
    headroomMin: p.headroomMin,
    nextSession: p.nextSession ? `${SESSION[p.nextSession.id] ?? p.nextSession.id} at ${t(p.nextSession.start)}` : 'no session left',
    readyAt: t(p.readyAt),
    makesNextSession: p.headroomMin !== null && p.headroomMin >= 0,
    openFaults: w.faults.filter((f) => f.carId === carId && f.status !== 'resolved').length,
    criticalPath: names(p.criticalPath),
    blocker: p.blocker,
    planInForce: ctx.choices[carId]?.title ?? 'Current plan',
  };
};

/** Headroom, ready time, blocker and critical path for every car. */
export function weekendStatus(ctx: Ctx) {
  const { w } = ctx;
  const plan = teamPlan(w, ctx.choices, ctx.state);
  const t = clock(w);
  const allowed = curfewExceptionsFor(w.event.season);
  const cars = w.cars.map((c) => carLine(ctx, plan, c.id));
  return {
    event: w.event.name,
    team: w.team.name,
    plannedAt: t(plan.plannedAt),
    timesAre: `track local time (${w.event.trackTimeZone})`,
    cars,
    curfewExceptionsLeft: Object.fromEntries((['RP1', 'RP2', 'RP3'] as const).map((p) => [p, `${allowed[p] - (w.team.curfewExceptionsUsed[p] ?? 0)} of ${allowed[p]}`])),
    summary: cars
      .map((c) => `Car ${c.car}: ${c.headroom} to ${c.nextSession}, ready ${c.readyAt}. ${c.makesNextSession ? 'Makes it.' : 'Misses it.'}${c.blocker ? ` ${c.blocker}.` : ''}`)
      .join(' '),
    source: 'Ferma deterministic scheduler',
  };
}

/** Every repair option for a car with ready time, headroom, costs and side effects (FIA articles cited). */
export function carOptions(ctx: Ctx, carNumber: number | string) {
  const { w } = ctx;
  const car = carByNumber(w, carNumber);
  const t = clock(w);
  const options = optionsFor(w, ctx.choices, car.id, ctx.state).map((o) => ({
    title: o.title,
    recommended: o.recommended,
    inForce: o.applied,
    available: o.available,
    unavailableReason: o.unavailableReason,
    target: o.target ? `${SESSION[o.target.id] ?? o.target.label} at ${t(o.target.start)}` : null,
    readyAt: o.readyAt ? t(o.readyAt) : null,
    headroom: o.headroomMin === null ? null : headroomText(o.headroomMin),
    costs: o.costs.map((c) => (c.article ? `${c.text} (FIA ${c.article})` : c.text)),
    sideEffects: o.sideEffects.map((s) => (s.article ? `${s.text} (FIA ${s.article})` : s.text)),
  }));
  const rec = options.find((o) => o.recommended);
  return {
    car: car.number,
    options,
    recommendation: rec ? `${rec.title}: ${rec.headroom} to ${rec.target}.` : 'No available option makes the next session.',
    howToApply: 'A person applies an option from the Options drawer on the Ferma board; it is logged with their name.',
  };
}

/**
 * "If car 23 takes car 2's spare floor, what happens to car 2's cover?" Re-runs the scheduler with the
 * borrowed spare and reports both cars, plus how long the lending car is without cover.
 */
export function whatIfBorrow(ctx: Ctx, borrowerCarNumber: number | string, part: string) {
  const { w } = ctx;
  const borrower = carByNumber(w, borrowerCarNumber);
  const q = part.toLowerCase().replace(/^spare\s+/, '').trim();
  const partType = w.partTypes.find((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase().split(' ')[0]));
  if (!partType) throw new Error(`No part type matches "${part}". Known parts: ${w.partTypes.map((p) => p.name).join(', ')}.`);
  const options = optionsFor(w, ctx.choices, borrower.id, ctx.state);
  const borrow = options.find((o) => o.kind === 'borrow_spare' && o.title.toLowerCase().includes(partType.name.toLowerCase()));
  const before = teamPlan(w, ctx.choices, ctx.state);
  if (!borrow) {
    return {
      possible: false,
      answer: `Car ${borrower.number} has no open job that needs a ${partType.name.toLowerCase()} from another car's cover, so there is nothing to borrow. Its plan stays at ${headroomText(before.cars.find((c) => c.carId === borrower.id)!.headroomMin)}.`,
    };
  }
  const others = mergeChoices(ctx.choices, borrower.id);
  const after = schedule(
    { ...w, now: ctx.state?.plannedAt ?? w.now },
    {
      ...others,
      locked: ctx.state?.locked,
      spareAssignments: { ...others.spareAssignments, ...borrow.scheduleOptions.spareAssignments },
      curfewExceptions: [...new Set([...(others.curfewExceptions ?? []), ...(borrow.scheduleOptions.curfewExceptions ?? [])])],
    },
  );
  const cars = w.cars.map((c) => {
    const b = carLine(ctx, before, c.id);
    const a = carLine(ctx, after, c.id);
    return { car: c.number, before: b.headroom, after: a.headroom, nextSession: a.nextSession };
  });
  const lender = cars.find((c) => c.car !== borrower.number)!;
  return {
    possible: true,
    option: borrow.title,
    cars,
    coverExposure: borrow.sideEffects.map((s) => s.text),
    costs: borrow.costs.map((c) => c.text),
    answer:
      `If car ${borrower.number} takes car ${lender.car}'s spare ${partType.name.toLowerCase()}: car ${borrower.number} goes from ${cars.find((c) => c.car === borrower.number)!.before} to ${cars.find((c) => c.car === borrower.number)!.after}; ` +
      `car ${lender.car} stays at ${lender.after}. ${borrow.sideEffects.map((s) => s.text).join(' ')}`.trim(),
  };
}

/** Where a fault request sits in the plan: its jobs, mechanics, times, spare, duration source and why. */
export function explainFault(ctx: Ctx, issueKey: string) {
  const { w } = ctx;
  const key = issueKey.trim().toUpperCase();
  const fault = w.faults.find((f) => f.issueKey === key);
  if (!fault) throw new Error(`${key} is not a fault Ferma knows. It must be a request in the fault project.`);
  const plan = teamPlan(w, ctx.choices, ctx.state);
  const t = clock(w);
  const name = (id: string) => w.mechanics.find((m) => m.id === id)?.name ?? id;
  const car = w.cars.find((c) => c.id === fault.carId)!;
  const jobs = plan.jobs
    .filter((j) => j.faultId === fault.id)
    .map((j) => ({
      job: j.name,
      time: `${t(j.start)}–${t(j.end)}`,
      mechanics: j.mechanicIds.map(name),
      onCriticalPath: j.critical,
      why: j.explanation,
      duration: j.duration.text,
      spare: j.spare ? `${j.spare.serial} (${j.spare.location.replace('_', ' ')})${j.spare.borrowedFromCarId ? ', borrowed' : ''}` : null,
    }));
  return {
    issueKey: key,
    car: car.number,
    summary: fault.summary,
    status: fault.status,
    jobs,
    unscheduled: plan.unscheduled.filter((u) => u.id.startsWith(`${fault.id}/`)).map((u) => `${u.name}: ${u.reason}`),
  };
}

/** Rules Ferma plans with that match a topic or an article number, in plain words with article and page. */
export function findRules(query: string) {
  const view = buildRulesView();
  const words = query.toLowerCase().split(/[^a-z0-9.]+/).filter((x) => x.length > 1);
  const items = view.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.title })));
  const score = (i: (typeof items)[number]) => {
    const hay = `${i.section} ${i.title} ${i.plain} ${i.article} ${i.how}`.toLowerCase();
    return words.reduce((n, w) => n + (hay.includes(w) ? (i.article.toLowerCase().includes(w) ? 3 : 1) : 0), 0);
  };
  const hits = items
    .map((i) => ({ i, s: score(i) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 5)
    .map(({ i }) => ({ rule: i.title, inPlainWords: i.plain, article: `FIA ${i.article}${i.page ? `, page ${i.page}` : ''}`, howFermaUsesIt: i.how }));
  return {
    rulesFile: `v${view.version}`,
    source: `${view.source.title}, Issue ${view.source.issue} (${view.source.issueDate})`,
    pdf: view.source.url,
    rules: hits,
    note: hits.length ? undefined : 'No rule matched. Try curfew, parc fermé, spare chassis, pit lane or an article such as B9.5.',
  };
}
