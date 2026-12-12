import type { Car, Fault, FaultType, HistoricalJob, IsoTime, JobTemplate, Mechanic, PartAsset, PartType, RaceEvent, Severity } from '../domain/types';
import { describeEstimate, learnDurations } from './learned';
import { curfewWindows, type CurfewWindow } from './curfew';
import type { CarPlan, Plan, ScheduledJob, ScheduleOptions, SpareUse, UnscheduledJob, Wait } from './types';

/**
 * Deterministic repair scheduler. No randomness, no clock reads, no LLM: the same input gives the same plan.
 *
 * Method: serial list scheduling. Jobs come from the templates of each open fault. The eligible job with
 * the longest remaining chain (its own duration plus the longest chain of successors) goes next, ties
 * broken by fault severity, when the fault was logged, and job id. Each job is placed at the earliest time
 * when its predecessors are done, its spare is at the car, enough mechanics with the skill are free for
 * the whole job (own crew first, then shared mechanics) and it overlaps no Restricted Period. Jobs are
 * not split. Every job records the constraint that held it, which is also how the critical path is found.
 * Durations: the template estimate until there are enough resolved past jobs, then the learned 80th
 * percentile (learned.ts); an applied option can still set a duration.
 */

export const SCHEDULER_VERSION = '1.1.0';

export interface ScheduleInput {
  now: IsoTime;
  event: RaceEvent;
  cars: Car[];
  mechanics: Mechanic[];
  faultTypes: FaultType[];
  faults: Fault[];
  parts: PartAsset[];
  partTypes: PartType[];
  /** Resolved jobs from earlier faults: durations are learned from them (see learned.ts). */
  history?: HistoricalJob[];
}

const MIN = 60_000;
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

interface Job {
  id: string;
  fault: Fault;
  template: JobTemplate;
  durationMs: number;
  duration: ScheduledJob['duration'];
  preds: string[];
  succs: string[];
  priority: number;
}

interface Interval {
  start: number;
  end: number;
  jobId: string;
}

export function schedule(input: ScheduleInput, options: ScheduleOptions = {}): Plan {
  const now = Date.parse(input.now);
  const tz = input.event.trackTimeZone;
  const exceptions = new Set(options.curfewExceptions ?? []);
  const allWindows = curfewWindows(input.event);
  const windows = allWindows.filter((w) => !exceptions.has(w.id)).map((w) => ({ ...w, s: Date.parse(w.start), e: Date.parse(w.end) }));

  const jobs = buildJobs(input, options);
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const order = topologicalOrder(jobs, byId);
  for (const j of [...order].reverse()) {
    j.priority = j.durationMs + Math.max(0, ...j.succs.map((s) => byId.get(s)!.priority));
  }

  const busy = new Map<string, Interval[]>(input.mechanics.map((m) => [m.id, []]));
  const usedParts = new Set<string>();
  const placed = new Map<string, ScheduledJob & { s: number; e: number }>();
  const unscheduled: UnscheduledJob[] = [];
  const failed = new Set<string>();
  const remaining = new Set(jobs.map((j) => j.id));

  // Jobs that already started keep their slot; everything else is planned around them.
  for (const job of order) {
    const lock = options.locked?.[job.id];
    if (!lock) continue;
    const s = Date.parse(lock.start);
    const e = Date.parse(lock.end);
    const part = lock.partId ? input.parts.find((p) => p.id === lock.partId) ?? null : null;
    if (part) usedParts.add(part.id);
    for (const m of lock.mechanicIds) busy.get(m)?.push({ start: s, end: e, jobId: job.id });
    const t = job.template;
    remaining.delete(job.id);
    placed.set(job.id, {
      id: job.id,
      faultId: job.fault.id,
      issueKey: job.fault.issueKey,
      carId: job.fault.carId,
      faultTypeId: job.fault.faultTypeId,
      jobKey: t.key,
      name: t.name,
      skill: t.skill,
      crew: t.crew,
      durationMin: mins(e - s),
      duration: job.duration,
      start: lock.start,
      end: lock.end,
      mechanicIds: lock.mechanicIds,
      spare: part && {
        partId: part.id,
        serial: part.serial,
        location: part.location,
        availableAt: part.availableAt,
        borrowedFromCarId: part.coverForCarId && part.coverForCarId !== job.fault.carId ? part.coverForCarId : null,
      },
      predecessors: job.preds,
      waits: [],
      critical: false,
      explanation: e <= now ? `Done at ${hhmm(lock.end, tz)}.` : `In progress since ${hhmm(lock.start, tz)}, done ${hhmm(lock.end, tz)}.`,
      parcFerme: t.parcFerme,
      locked: true,
      s,
      e,
    });
  }

  while (remaining.size) {
    const eligible = [...remaining].map((id) => byId.get(id)!).filter((j) => j.preds.every((p) => placed.has(p) || failed.has(p)));
    eligible.sort(comparePriority);
    const job = eligible[0];
    remaining.delete(job.id);
    const t = job.template;

    const blockedBy = job.preds.find((p) => failed.has(p));
    if (blockedBy) {
      fail(job, `Waits for ${byId.get(blockedBy)!.template.name}, which could not be scheduled.`);
      continue;
    }

    // Spare
    let spare: (SpareUse & { name: string }) | null = null;
    if (t.sparePartTypeId) {
      const part = pickSpare(input, job, options, usedParts);
      if (typeof part === 'string') {
        fail(job, part);
        continue;
      }
      usedParts.add(part.id);
      spare = {
        partId: part.id,
        serial: part.serial,
        location: part.location,
        availableAt: part.availableAt,
        borrowedFromCarId: part.coverForCarId && part.coverForCarId !== job.fault.carId ? part.coverForCarId : null,
        name: partTypeName(input, part.partTypeId),
      };
    }

    // Mechanics who may do it
    const eligibleMechs = input.mechanics
      .filter((m) => m.skills.includes(t.skill) && (m.carId === job.fault.carId || m.carId === null))
      .sort((a, b) => Number(a.carId === null) - Number(b.carId === null) || a.id.localeCompare(b.id));
    if (eligibleMechs.length < t.crew) {
      if (spare) usedParts.delete(spare.partId);
      fail(job, `Needs ${t.crew} ${t.skill} mechanic${t.crew > 1 ? 's' : ''}; the car's crew and shared mechanics have ${eligibleMechs.length}.`);
      continue;
    }

    // Earliest start from predecessors, spare and now
    const predEnds = job.preds.map((p) => ({ id: p, e: placed.get(p)!.e }));
    const predEnd = Math.max(now, ...predEnds.map((p) => p.e));
    const spareAt = spare ? Math.max(now, Date.parse(spare.availableAt)) : now;
    const est = Math.max(predEnd, spareAt);

    // Earliest slot with enough free mechanics and no curfew overlap
    const candidates = new Set<number>([est]);
    for (const m of eligibleMechs) for (const iv of busy.get(m.id)!) if (iv.end > est) candidates.add(iv.end);
    for (const w of windows) if (w.e > est) candidates.add(w.e);
    let start = -1;
    let crew: Mechanic[] = [];
    for (const c of [...candidates].sort((a, b) => a - b)) {
      const end = c + job.durationMs;
      if (windows.some((w) => c < w.e && end > w.s)) continue;
      const free = eligibleMechs.filter((m) => busy.get(m.id)!.every((iv) => iv.end <= c || iv.start >= end));
      if (free.length >= t.crew) {
        start = c;
        crew = free.slice(0, t.crew);
        break;
      }
    }
    const end = start + job.durationMs;
    for (const m of crew) busy.get(m.id)!.push({ start, end, jobId: job.id });

    // Why it starts when it does
    const waits: Wait[] = [];
    for (const p of predEnds) {
      if (p.e > now) waits.push({ kind: 'predecessor', jobId: p.id, until: iso(p.e), delayMin: mins(p.e - Math.max(now, spareAt, ...predEnds.filter((q) => q.id !== p.id).map((q) => q.e))) });
    }
    if (spare && spareAt > now) {
      waits.push({ kind: 'spare', partId: spare.partId, partName: spare.name, location: spare.location, until: iso(spareAt), delayMin: mins(spareAt - predEnd) });
    }
    if (start > est) {
      const curfew = windows.find((w) => w.e === start && est < w.e && est + job.durationMs > w.s);
      if (curfew) waits.push({ kind: 'curfew', periodId: curfew.id, until: iso(start), delayMin: mins(start - est) });
      else waits.push({ kind: 'mechanic', skill: t.skill, crew: t.crew, until: iso(start), delayMin: mins(start - est) });
    }
    const binding = waits.filter((w) => Date.parse(w.until) === start);
    waits.sort((a, b) => b.delayMin - a.delayMin);

    placed.set(job.id, {
      id: job.id,
      faultId: job.fault.id,
      issueKey: job.fault.issueKey,
      carId: job.fault.carId,
      faultTypeId: job.fault.faultTypeId,
      jobKey: t.key,
      name: t.name,
      skill: t.skill,
      crew: t.crew,
      durationMin: mins(job.durationMs),
      duration: job.duration,
      start: iso(start),
      end: iso(end),
      mechanicIds: crew.map((m) => m.id),
      spare: spare && { partId: spare.partId, serial: spare.serial, location: spare.location, availableAt: spare.availableAt, borrowedFromCarId: spare.borrowedFromCarId },
      predecessors: job.preds,
      waits,
      critical: false,
      explanation: explain(binding, start, now, tz, byId),
      parcFerme: t.parcFerme,
      locked: false,
      s: start,
      e: end,
    });
  }

  function fail(job: Job, reason: string) {
    failed.add(job.id);
    unscheduled.push({ id: job.id, carId: job.fault.carId, name: job.template.name, reason });
  }

  const cars = input.cars.map((car) => carPlan(car, input, [...placed.values()], unscheduled, busy, now, tz));
  const critical = new Set(cars.flatMap((c) => c.criticalPath));
  const scheduled = [...placed.values()]
    .map(({ s: _s, e: _e, ...j }) => ({ ...j, critical: critical.has(j.id) }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));

  return {
    schedulerVersion: SCHEDULER_VERSION,
    plannedAt: input.now,
    jobs: scheduled,
    unscheduled,
    cars,
    curfewWindows: allWindows.map((w: CurfewWindow) => ({ ...w, excepted: exceptions.has(w.id) })),
  };
}

/** Expands open faults into jobs and resolves predecessors ("jobKey" or "faultTypeId/jobKey" on the same car). */
function buildJobs(input: ScheduleInput, options: ScheduleOptions): Job[] {
  const open = input.faults.filter((f) => f.status !== 'resolved');
  const learned = learnDurations(input.faultTypes, input.history ?? []);
  const jobs: Job[] = [];
  for (const fault of open) {
    const ft = input.faultTypes.find((x) => x.id === fault.faultTypeId);
    if (!ft) throw new Error(`Fault ${fault.id} has unknown fault type ${fault.faultTypeId}`);
    for (const template of ft.jobs) {
      const key = `${ft.id}/${template.key}`;
      const est = learned[key];
      const override = options.durations?.[key];
      const duration: ScheduledJob['duration'] =
        override !== undefined
          ? { source: 'override', templateMin: template.durationMin, samples: est.samples, range: est.range, text: `Set by the applied option: ${override} min` }
          : { source: est.source, templateMin: template.durationMin, samples: est.samples, range: est.range, text: describeEstimate(est) };
      const minutes = override ?? est.minutes;
      jobs.push({ id: `${fault.id}/${template.key}`, fault, template, durationMs: minutes * MIN, duration, preds: [], succs: [], priority: 0 });
    }
  }
  const byId = new Map(jobs.map((j) => [j.id, j]));
  for (const job of jobs) {
    for (const ref of job.template.predecessors) {
      const ids = ref.includes('/')
        ? open
            .filter((f) => f.carId === job.fault.carId && f.faultTypeId === ref.split('/')[0])
            .map((f) => `${f.id}/${ref.split('/')[1]}`)
        : [`${job.fault.id}/${ref}`];
      for (const id of ids) {
        if (!byId.has(id) || job.preds.includes(id)) continue;
        job.preds.push(id);
        byId.get(id)!.succs.push(job.id);
      }
    }
  }
  return jobs;
}

function topologicalOrder(jobs: Job[], byId: Map<string, Job>): Job[] {
  const state = new Map<string, 'visiting' | 'done'>();
  const out: Job[] = [];
  const visit = (j: Job, path: string[]) => {
    if (state.get(j.id) === 'done') return;
    if (state.get(j.id) === 'visiting') throw new Error(`Job templates form a cycle: ${[...path, j.id].join(' -> ')}`);
    state.set(j.id, 'visiting');
    for (const p of j.preds) visit(byId.get(p)!, [...path, j.id]);
    state.set(j.id, 'done');
    out.push(j);
  };
  [...jobs].sort((a, b) => a.id.localeCompare(b.id)).forEach((j) => visit(j, []));
  return out;
}

function comparePriority(a: Job, b: Job): number {
  return (
    b.priority - a.priority ||
    SEVERITY_RANK[a.fault.severity] - SEVERITY_RANK[b.fault.severity] ||
    a.fault.loggedAt.localeCompare(b.fault.loggedAt) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * The spare a job uses: a forced assignment if given; otherwise the earliest-available free part of the
 * right type that is not another car's cover (own cover wins a tie). Returns a reason when there is none.
 */
function pickSpare(input: ScheduleInput, job: Job, options: ScheduleOptions, used: Set<string>): PartAsset | string {
  const typeId = job.template.sparePartTypeId!;
  const forced = options.spareAssignments?.[job.id];
  if (forced) {
    const part = input.parts.find((p) => p.id === forced);
    if (!part || part.partTypeId !== typeId || part.installedOnCarId) return `Assigned spare ${forced} is not a free ${partTypeName(input, typeId)}.`;
    if (used.has(part.id)) return `Assigned spare ${part.serial} is already used by another job.`;
    return part;
  }
  const carId = job.fault.carId;
  const free = input.parts
    .filter((p) => p.partTypeId === typeId && !p.installedOnCarId && !used.has(p.id) && (p.coverForCarId === null || p.coverForCarId === carId))
    .sort(
      (a, b) =>
        a.availableAt.localeCompare(b.availableAt) ||
        Number(b.coverForCarId === carId) - Number(a.coverForCarId === carId) ||
        a.id.localeCompare(b.id),
    );
  return free[0] ?? `No free ${partTypeName(input, typeId)} spare for this car.`;
}

function carPlan(
  car: Car,
  input: ScheduleInput,
  placed: (ScheduledJob & { s: number; e: number })[],
  unscheduled: UnscheduledJob[],
  busy: Map<string, Interval[]>,
  now: number,
  tz: string,
): CarPlan {
  const own = placed.filter((j) => j.carId === car.id);
  const readyMs = Math.max(now, ...own.map((j) => j.e));
  const next = input.event.sessions
    .filter((s) => Date.parse(s.start) > now)
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  const stuck = unscheduled.filter((u) => u.carId === car.id);

  // Walk back from the last job through whatever held each job: a predecessor, or the job that freed its mechanic.
  const path: string[] = [];
  let cur = own.filter((j) => j.e === readyMs).sort((a, b) => a.id.localeCompare(b.id))[0];
  while (cur) {
    path.unshift(cur.id);
    const c: typeof cur = cur;
    const pred = placed.find((p) => c.predecessors.includes(p.id) && p.e === c.s);
    const mech = c.waits.some((w) => w.kind === 'mechanic' && Date.parse(w.until) === c.s)
      ? placed.find((p) => p.e === c.s && c.mechanicIds.some((m) => busy.get(m)!.some((iv) => iv.jobId === p.id)))
      : undefined;
    cur = pred ?? mech!;
  }
  const criticalJobs = own.filter((j) => path.includes(j.id));
  const worst = criticalJobs.flatMap((j) => j.waits.filter((w) => w.kind !== 'predecessor')).sort((a, b) => b.delayMin - a.delayMin)[0];

  let blocker: string | null = null;
  if (stuck.length) blocker = `${stuck[0].name}: ${stuck[0].reason}`;
  else if (worst) blocker = waitLine(worst, tz);
  else if (criticalJobs.length) blocker = `Repair chain of ${criticalJobs.length} job${criticalJobs.length > 1 ? 's' : ''}, no waiting`;

  return {
    carId: car.id,
    readyAt: iso(readyMs),
    nextSession: next ? { id: next.id, start: next.start } : null,
    headroomMin: next && !stuck.length ? mins(Date.parse(next.start) - readyMs) : null,
    criticalPath: path,
    criticalPathMin: mins(readyMs - now),
    blocker,
    openJobs: own.length + stuck.length,
  };
}

function explain(binding: Wait[], start: number, now: number, tz: string, byId: Map<string, Job>): string {
  if (start === now || !binding.length) return 'Starts now: nothing to wait for.';
  return binding
    .map((w) => (w.kind === 'predecessor' ? `Waits for ${byId.get(w.jobId)!.template.name.toLowerCase()} (done ${hhmm(w.until, tz)})` : waitLine(w, tz)))
    .join('; ');
}

function waitLine(w: Wait, tz: string): string {
  switch (w.kind) {
    case 'spare':
      return `Waiting for ${w.partName.toLowerCase()} spare (${w.location.replace('_', ' ')}), ETA ${hhmm(w.until, tz)}`;
    case 'mechanic':
      return `Waiting for ${w.crew > 1 ? `${w.crew} ${w.skill} mechanics` : `a ${w.skill} mechanic`}, free at ${hhmm(w.until, tz)}`;
    case 'curfew':
      return `Curfew (${w.periodId}) until ${hhmm(w.until, tz)}`;
    case 'predecessor':
      return `Waits for ${w.jobId} (done ${hhmm(w.until, tz)})`;
  }
}

function partTypeName(input: ScheduleInput, partTypeId: string): string {
  return input.partTypes.find((p) => p.id === partTypeId)?.name ?? partTypeId;
}

const iso = (ms: number) => new Date(ms).toISOString();
const mins = (ms: number) => Math.round(ms / MIN);
const hhmm = (t: IsoTime, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(new Date(t));
