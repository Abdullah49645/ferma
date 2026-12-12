import { kvs } from '@forge/kvs';
import { enc, forgeClient } from './atlassian/client';
import type { DemoWeekend } from './domain/types';
import { parseFaultRequest } from './intake/parseFault';
import { teamPlan, type Choices } from './options/applied';
import { replanState, type PlanState } from './scheduler/replan';
import type { SeedState } from './seed/seedDemo';

/** Forge storage keys. */
export const KEYS = {
  seed: 'seed:state',
  weekend: 'demo:weekend',
  clock: 'demo:clock',
  faultProject: 'settings:faultProjectKey',
  choices: 'plan:choices',
  log: 'plan:log',
  planState: 'plan:state',
  events: 'plan:events',
  triage: 'intake:triage',
} as const;

export interface DemoClock {
  /** Demo time at the moment the demo was loaded. */
  demoStart: string;
  /** Real time at that moment. */
  realStart: string;
}

export interface PlanEvent {
  at: string;
  text: string;
  issueKey?: string;
}

export interface TriageItem {
  issueKey: string;
  summary: string;
  reason: string;
  at: string;
}

export const demoNowOf = (clock: DemoClock) => new Date(Date.parse(clock.demoStart) + (Date.now() - Date.parse(clock.realStart))).toISOString();

export async function loadContext() {
  const [w, clock, choices, state] = await Promise.all([
    kvs.get<DemoWeekend>(KEYS.weekend),
    kvs.get<DemoClock>(KEYS.clock),
    kvs.get<Choices>(KEYS.choices),
    kvs.get<PlanState>(KEYS.planState),
  ]);
  return { w: w ?? null, clock: clock ?? null, choices: choices ?? {}, state: state ?? null };
}

async function addEvent(e: PlanEvent) {
  const events = (await kvs.get<PlanEvent[]>(KEYS.events)) ?? [];
  await kvs.set(KEYS.events, [e, ...events].slice(0, 30));
}

/**
 * Re-plans at the current demo time: jobs that started under the current plan keep their slot, the rest is
 * planned again. `faults` replaces the weekend's fault list first (a new or resolved fault).
 */
export async function replan(reason: string, change?: { weekend?: DemoWeekend; issueKey?: string }) {
  const { w, clock, choices, state } = await loadContext();
  if (!w || !clock) throw new Error('Load the demo weekend first.');
  const now = demoNowOf(clock);
  const previous = teamPlan(w, choices, state);
  const next = replanState(previous, now);
  if (change?.weekend) await kvs.set(KEYS.weekend, change.weekend);
  await kvs.set(KEYS.planState, next);
  await addEvent({ at: now, text: reason, issueKey: change?.issueKey });
  return next;
}

interface IssueFields {
  summary: string;
  description: string | null;
  project: { key: string };
  status: { statusCategory: { key: string } };
}

/**
 * A JSM request was created or changed. New requests in Ferma's fault project become faults (parsed
 * deterministically) and trigger a re-plan; a fault whose request is done is resolved and re-planned.
 * Anything Ferma cannot read is kept for triage instead of being guessed.
 */
export async function handleIssueEvent(issueKey: string, kind: 'created' | 'updated'): Promise<string> {
  const seed = await kvs.get<SeedState>(KEYS.seed);
  if (!seed?.completed.includes('store')) return 'Demo weekend not loaded yet.';
  const { w, clock } = await loadContext();
  if (!w || !clock) return 'No weekend.';

  const issue = await forgeClient('app').request<{ fields: IssueFields }>('GET', `/rest/api/2/issue/${enc(issueKey)}?fields=summary,description,project,status`);
  if (issue.fields.project.key !== seed.projectKey) return `Not in ${seed.projectKey}.`;
  const existing = w.faults.find((f) => f.issueKey === issueKey);
  const done = issue.fields.status.statusCategory.key === 'done';

  if (existing) {
    if (done && existing.status !== 'resolved') {
      const weekend = { ...w, faults: w.faults.map((f) => (f.id === existing.id ? { ...f, status: 'resolved' as const } : f)) };
      await replan(`${issueKey} resolved: re-planned without it`, { weekend, issueKey });
      return 'Resolved and re-planned.';
    }
    return 'Already known.';
  }
  if (kind === 'updated' && done) return 'Closed before Ferma saw it.';

  const now = demoNowOf(clock);
  const parsed = parseFaultRequest(
    { issueKey, projectKey: issue.fields.project.key, summary: issue.fields.summary, description: issue.fields.description ?? '', createdAt: now },
    w,
    now,
  );
  if (!parsed.ok) {
    const triage = (await kvs.get<TriageItem[]>(KEYS.triage)) ?? [];
    if (!triage.some((t) => t.issueKey === issueKey)) {
      await kvs.set(KEYS.triage, [{ issueKey, summary: issue.fields.summary, reason: parsed.reason, at: now }, ...triage].slice(0, 20));
    }
    return `Needs triage: ${parsed.reason}`;
  }
  const weekend = { ...w, faults: [...w.faults, parsed.fault] };
  const car = w.cars.find((c) => c.id === parsed.fault.carId)!;
  await replan(`New fault ${issueKey} on car ${car.number}: re-planned`, { weekend, issueKey });
  await forgeClient('app')
    .request('PUT', `/rest/api/3/issue/${enc(issueKey)}/properties/ferma`, {
      faultId: parsed.fault.id,
      carId: parsed.fault.carId,
      partAssetId: parsed.fault.partAssetId,
      faultTypeId: parsed.fault.faultTypeId,
      severity: parsed.fault.severity,
      cause: parsed.fault.cause,
    })
    .catch(() => undefined);
  return 'Added and re-planned.';
}
