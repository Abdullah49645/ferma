import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { enc, forgeClient } from './atlassian/client';
import type { DemoWeekend } from './domain/types';
import { curfewExceptionsFor, summarizeRules } from './rules/rules';
import { buildRulesView } from './rules/rulesView';
import { carOptions, explainFault, findRules, weekendStatus, whatIfBorrow, type Ctx } from './assistant/answers';
import { curfewWindows } from './scheduler/curfew';
import { describeEstimate, learnDurations, MIN_SAMPLES, PLAN_PERCENTILE } from './scheduler/learned';
import { generateDemoWeekend } from './demo/generateWeekend';
import { OBJECT_TYPES, SCHEMA } from './seed/assetsModel';
import { appliedComment, optionsFor, teamPlan, type AppliedChoice, type Choices } from './options/applied';
import { demoNowOf, handleIssueEvent, KEYS, loadContext, replan, type DemoClock, type PlanEvent, type TriageItem } from './live';
import { chooseFaultProject, listServiceProjects, NeedsProjectError, runSeedStep, STEPS, type SeedState } from './seed/seedDemo';



const resolver = new Resolver();

async function seedSummary() {
  const state = await kvs.get<SeedState>(KEYS.seed);
  const completed = state?.completed.length ?? 0;
  return { completed, total: STEPS.length, done: completed === STEPS.length, lastError: state?.lastError ?? null };
}

resolver.define('getStatus', async () => ({
  app: 'Ferma',
  rules: summarizeRules(),
  seed: await seedSummary(),
  serverTime: new Date().toISOString(),
}));

/** Service projects the admin can pick for fault requests, with the one Ferma would use by default. */
resolver.define('listServiceProjects', async () => {
  const projects = await listServiceProjects(forgeClient('app'), forgeClient('user'));
  const saved = await kvs.get<string>(KEYS.faultProject);
  const suggested = chooseFaultProject(projects, saved && projects.some((p) => p.projectKey === saved) ? saved : undefined);
  return { projects, selectedKey: suggested?.projectKey ?? null };
});

resolver.define('seedStep', async ({ payload, context }) => {
  const chosen = (payload as { projectKey?: string } | undefined)?.projectKey;
  if (chosen) await kvs.set(KEYS.faultProject, chosen);
  const projectKey = chosen ?? (await kvs.get<string>(KEYS.faultProject)) ?? undefined;
  try {
    return await runSeedStep({
      app: forgeClient('app'),
      user: forgeClient('user'),
      accountId: context.accountId as string,
      projectKey,
      load: () => kvs.get<SeedState>(KEYS.seed),
      save: (s) => kvs.set(KEYS.seed, s),
      saveWeekend: async (w) => {
        await kvs.set(KEYS.weekend, w);
        await kvs.set<DemoClock>(KEYS.clock, { demoStart: w.now, realStart: new Date().toISOString() });
        // A fresh weekend starts from its own plan: forget earlier choices, re-plans and triage.
        await Promise.all([KEYS.choices, KEYS.planState, KEYS.events, KEYS.triage].map((k) => kvs.delete(k)));
      },
    });
  } catch (e) {
    // Errors thrown from a resolver lose their type in the UI; return this one as data so the UI can show the picker.
    if (e instanceof NeedsProjectError) return { needsProject: true, message: e.message };
    throw e;
  }
});

resolver.define('getWeekendSummary', async () => {
  const { w, clock, choices, state } = await loadContext();
  if (!w || !clock) return null;
  const demoNow = demoNowOf(clock);
  const plan = teamPlan(w, choices, state);
  const [events, triage] = await Promise.all([kvs.get<PlanEvent[]>(KEYS.events), kvs.get<TriageItem[]>(KEYS.triage)]);
  // A chosen spare chassis or skipped session changes the target, not the jobs: report that option's numbers.
  const carView = (carId: string) => {
    const base = plan.cars.find((p) => p.carId === carId) ?? null;
    const choice = choices[carId];
    if (!base || !choice || (choice.kind !== 'spare_chassis' && choice.kind !== 'skip_session')) return base;
    const o = optionsFor(w, choices, carId, state).find((x) => x.id === choice.optionId);
    return o ? { ...base, readyAt: o.readyAt ?? base.readyAt, headroomMin: o.headroomMin, nextSession: o.target && { id: o.target.id, start: o.target.start }, blocker: o.title } : base;
  };
  return {
    plannedAt: plan.plannedAt,
    event: { name: w.event.name, trackTimeZone: w.event.trackTimeZone, homeTimeZone: w.event.homeTimeZone, sessions: w.event.sessions },
    team: w.team.name,
    demoNow,
    cars: w.cars.map((c) => ({
      id: c.id,
      number: c.number,
      chassis: w.chassis.find((ch) => ch.id === c.chassisId)?.serial ?? '',
      openFaults: w.faults.filter((f) => f.carId === c.id && f.status !== 'resolved').length,
      plan: carView(c.id),
      applied: choices[c.id] ? { title: choices[c.id].title, by: choices[c.id].chosenBy.displayName, at: choices[c.id].chosenAtDemo } : null,
    })),
    inbox: w.faults
      .filter((f) => f.status === 'open')
      .sort((a, b) => b.loggedAt.localeCompare(a.loggedAt))
      .map((f) => ({ id: f.id, issueKey: f.issueKey, carNumber: w.cars.find((c) => c.id === f.carId)?.number, summary: f.summary, severity: f.severity, loggedAt: f.loggedAt })),
    timeline: {
      jobs: plan.jobs.map((j) => ({
        id: j.id,
        carId: j.carId,
        issueKey: j.issueKey,
        name: j.name,
        start: j.start,
        end: j.end,
        mechanicIds: j.mechanicIds,
        critical: j.critical,
        explanation: j.explanation,
        duration: j.duration.text,
        spare: j.spare ? `${j.spare.serial}${j.spare.borrowedFromCarId ? ' (borrowed)' : ''}` : null,
      })),
      unscheduled: plan.unscheduled,
      mechanics: w.mechanics.map((m) => ({ id: m.id, name: m.name, carId: m.carId, skills: m.skills })),
      curfewWindows: plan.curfewWindows,
    },
    curfewExceptions: (['RP1', 'RP2', 'RP3'] as const).map((id) => ({
      id,
      allowed: curfewExceptionsFor(w.event.season)[id],
      left: curfewExceptionsFor(w.event.season)[id] - w.team.curfewExceptionsUsed[id],
    })),
    events: events ?? [],
    triage: (triage ?? []).filter((t) => !w.faults.some((f) => f.issueKey === t.issueKey)),
    expected: w.expectedDemoOutcome,
  };
});

/** Re-plans now: started jobs keep their slot, the rest moves to the earliest feasible time. */
resolver.define('replanNow', async () => {
  await replan('Re-planned on request');
  return { ok: true };
});

/**
 * Demo helper: logs a new fault for car 2 in the fault project, as a real JSM request. The issue-created
 * trigger picks it up too; handling it here as well makes the board update without waiting for the event.
 */
resolver.define('logDemoFault', async () => {
  const seed = await kvs.get<SeedState>(KEYS.seed);
  if (!seed?.serviceDeskId || !seed.requestTypeId) throw new Error('Load the demo weekend first.');
  const body = {
    serviceDeskId: seed.serviceDeskId,
    requestTypeId: seed.requestTypeId,
    requestFieldValues: {
      summary: 'Car 2: Hydraulic weep at rear line union after FP3',
      description: ['Mechanic spotted fluid at the rear hydraulic line union during the post-session check.', '', 'Car: 2', 'Fault type: Hydraulic leak', 'Severity: major', 'Cause: failure'].join('\n'),
    },
  };
  const created = await forgeClient('user').request<{ issueKey: string }>('POST', '/rest/servicedeskapi/request', body);
  const result = await handleIssueEvent(created.issueKey, 'created');
  return { issueKey: created.issueKey, result };
});

resolver.define('getFaultContext', async ({ context }) => {
  const issue = (context.extension as { issue?: { key?: string } } | undefined)?.issue;
  const { w, choices, state } = await loadContext();
  const fault = w?.faults.find((f) => f.issueKey === issue?.key) ?? null;
  if (!w || !fault) return { issueKey: issue?.key ?? null, fault, rules: summarizeRules() };
  const plan = teamPlan(w, choices, state);
  const car = w.cars.find((c) => c.id === fault.carId)!;
  const carPlan = plan.cars.find((c) => c.carId === fault.carId)!;
  const name = (id: string) => w.mechanics.find((m) => m.id === id)?.name ?? id;
  return {
    issueKey: issue?.key ?? null,
    fault: { ...fault, carNumber: car.number, status: fault.status },
    trackTimeZone: w.event.trackTimeZone,
    homeTimeZone: w.event.homeTimeZone,
    car: { number: car.number, headroomMin: carPlan.headroomMin, nextSession: carPlan.nextSession, readyAt: carPlan.readyAt },
    jobs: plan.jobs
      .filter((j) => j.faultId === fault.id)
      .map((j) => ({ ...j, mechanics: j.mechanicIds.map(name) })),
    unscheduled: plan.unscheduled.filter((u) => u.id.startsWith(`${fault.id}/`)),
    rules: summarizeRules(),
  };
});

/** Repair options for a car: ready time, headroom, costs and side effects, from the deterministic engine. */
resolver.define('getOptions', async ({ payload }) => {
  const { carId } = payload as { carId: string };
  const { w, choices, state } = await loadContext();
  if (!w) return null;
  return { carId, carNumber: w.cars.find((c) => c.id === carId)?.number, trackTimeZone: w.event.trackTimeZone, options: optionsFor(w, choices, carId, state) };
});

/**
 * Applies an option for a car: stores it (the plan then runs with it), logs who chose it and when, and
 * writes an internal comment on each of the car's open fault requests.
 */
resolver.define('applyOption', async ({ payload, context }) => {
  const { carId, optionId } = payload as { carId: string; optionId: string };
  const { w, clock, choices, state } = await loadContext();
  if (!w || !clock) throw new Error('Load the demo weekend first.');
  const option = optionsFor(w, choices, carId, state).find((o) => o.id === optionId);
  if (!option) throw new Error('That option is no longer available. Reload the options.');
  if (!option.available) throw new Error(option.unavailableReason ?? 'That option is not available.');

  const user = forgeClient('user');
  const me = await user.request<{ displayName: string }>('GET', '/rest/api/3/myself').catch(() => ({ displayName: 'a team member' }));
  const accountId = context.accountId as string;
  const demoAt = demoNowOf(clock);
  if (option.kind === 'current') delete choices[carId];
  else {
    const choice: AppliedChoice = {
      carId,
      optionId,
      kind: option.kind,
      title: option.title,
      scheduleOptions: option.scheduleOptions,
      chosenBy: { accountId, displayName: me.displayName },
      chosenAtDemo: demoAt,
      chosenAtReal: new Date().toISOString(),
    };
    choices[carId] = choice;
  }
  await kvs.set(KEYS.choices, choices);
  const log = (await kvs.get<unknown[]>(KEYS.log)) ?? [];
  await kvs.set(KEYS.log, [...log, { carId, optionId, title: option.title, accountId, at: new Date().toISOString(), demoAt }].slice(-100));

  const car = w.cars.find((c) => c.id === carId)!;
  const body = appliedComment(option, car.number, me.displayName, demoAt, w.event.trackTimeZone);
  const keys = w.faults.filter((f) => f.carId === carId && f.status !== 'resolved' && f.issueKey).map((f) => f.issueKey!);
  const failed: string[] = [];
  for (const key of keys) {
    try {
      await user.request('POST', `/rest/servicedeskapi/request/${enc(key)}/comment`, { body, public: false });
    } catch {
      failed.push(key);
    }
  }
  return { applied: option.title, commented: keys.filter((k) => !failed.includes(k)), failed };
});

/** The Rules screen: every rule with its article, page and how Ferma uses it. */
resolver.define('getRulesView', async () => buildRulesView());

/** Jira administrators only: Setup changes affect everyone. */
async function requireAdmin() {
  const r = await forgeClient('user').request<{ permissions: Record<string, { havePermission: boolean }> }>('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER');
  if (!r.permissions.ADMINISTER?.havePermission) throw new Error('Only Jira administrators can change Ferma setup.');
}

/** Setup page: what Ferma is configured with (timetable, crew, templates, Assets mapping, fault project). */
resolver.define('getSetup', async () => {
  const [{ w, clock }, seed, faultProject] = await Promise.all([loadContext(), kvs.get<SeedState>(KEYS.seed), kvs.get<string>(KEYS.faultProject)]);
  const seedInfo = {
    completed: seed?.completed.length ?? 0,
    total: STEPS.length,
    done: seed?.completed.length === STEPS.length,
    projectKey: seed?.projectKey ?? null,
    lastError: seed?.lastError ?? null,
  };
  const assets = {
    schemaName: SCHEMA.name,
    schemaKey: SCHEMA.key,
    schemaId: seed?.schemaId ?? null,
    types: OBJECT_TYPES.map((t) => ({
      name: t.name,
      description: t.description,
      typeId: seed?.typeIds?.[t.name] ?? null,
      attributes: t.attributes.map((a) => a.name),
      objects: Object.keys(seed?.objectKeys ?? {}).filter((id) => objectTypeOfId(id) === t.name).length,
    })),
  };
  if (!w) return { seed: seedInfo, faultProject: faultProject ?? null, assets, weekend: null };
  return {
    seed: seedInfo,
    faultProject: faultProject ?? seed?.projectKey ?? null,
    assets,
    weekend: {
      event: { name: w.event.name, circuit: w.event.circuit, format: w.event.format, season: w.event.season, trackTimeZone: w.event.trackTimeZone, homeTimeZone: w.event.homeTimeZone },
      sessions: w.event.sessions,
      curfewWindows: curfewWindows(w.event),
      demoNow: clock ? demoNowOf(clock) : null,
      team: { name: w.team.name, curfewExceptionsUsed: w.team.curfewExceptionsUsed, spareChassisBuildMin: w.team.spareChassisBuildMin ?? 360 },
      cars: w.cars.map((c) => ({ id: c.id, number: c.number, chassis: w.chassis.find((x) => x.id === c.chassisId)?.serial ?? '' })),
      mechanics: w.mechanics,
      faultTypes: w.faultTypes,
      learned: {
        minSamples: MIN_SAMPLES,
        percentile: PLAN_PERCENTILE,
        historyJobs: w.history.length,
        estimates: Object.fromEntries(Object.entries(learnDurations(w.faultTypes, w.history)).map(([k, e]) => [k, { minutes: e.minutes, source: e.source, text: describeEstimate(e) }])),
      },
      partTypes: w.partTypes,
      addedFaults: w.faults.filter((f) => f.id.startsWith('f-jsm-')).map((f) => f.issueKey),
    },
  };
});

/** Ferma ids look like "car-23", "ch-02", "pt-floor", "pa-034". */
function objectTypeOfId(id: string): string {
  if (id.startsWith('car-')) return 'Car';
  if (id.startsWith('ch-')) return 'Chassis';
  if (id.startsWith('pt-')) return 'Part Type';
  return 'Part';
}

resolver.define('setFaultProject', async ({ payload }) => {
  await requireAdmin();
  const { projectKey } = payload as { projectKey: string };
  await kvs.set(KEYS.faultProject, projectKey);
  return { projectKey };
});

/**
 * Puts the demo back to its start: the generated weekend with the requests the seeder logged, a fresh demo
 * clock, and no applied options, re-plans or triage. Requests added later stay in Jira; Ferma lists them.
 */
resolver.define('resetDemo', async () => {
  await requireAdmin();
  const seed = await kvs.get<SeedState>(KEYS.seed);
  if (!seed || seed.completed.length !== STEPS.length) throw new Error('Load the demo weekend first.');
  const { w } = await loadContext();
  const added = (w?.faults ?? []).filter((f) => f.id.startsWith('f-jsm-') && f.status !== 'resolved').map((f) => f.issueKey);
  const fresh = generateDemoWeekend();
  await kvs.set(KEYS.weekend, { ...fresh, faults: fresh.faults.map((f) => ({ ...f, issueKey: seed.faultIssues[f.id] ?? null })) });
  await kvs.set<DemoClock>(KEYS.clock, { demoStart: fresh.now, realStart: new Date().toISOString() });
  await Promise.all([KEYS.choices, KEYS.planState, KEYS.events, KEYS.triage].map((k) => kvs.delete(k)));
  return { reset: true, stillOpenInJira: added };
});

export const handler = resolver.getDefinitions();

/** Forge trigger: Jira issue created or updated. */
export async function intake(event: { issue?: { key?: string }; eventType?: string }) {
  const key = event.issue?.key;
  if (!key) return;
  const kind = event.eventType?.includes('created') ? 'created' : 'updated';
  try {
    console.log(`intake ${kind} ${key}: ${await handleIssueEvent(key, kind)}`);
  } catch (e) {
    console.error(`intake ${kind} ${key} failed`, e);
  }
}

/*
 * Rovo actions (also served as tools by the rovo:mcp module). Each one loads the stored weekend and returns
 * what the deterministic scheduler says; Rovo only phrases it. Errors come back as text the agent can relay.
 */
type ActionPayload = Record<string, unknown>;

async function answer(fn: (ctx: Ctx) => unknown): Promise<unknown> {
  try {
    const { w, choices, state } = await loadContext();
    if (!w) return { error: 'The demo weekend is not loaded yet. An admin can load it from Ferma setup (Jira admin, Apps).' };
    return fn({ w, choices, state });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const str = (p: ActionPayload, k: string) => String(p[k] ?? '').trim();

export const rovoWeekendStatus = async () => answer((ctx) => weekendStatus(ctx));
export const rovoCarOptions = async (p: ActionPayload) => answer((ctx) => carOptions(ctx, str(p, 'carNumber')));
export const rovoWhatIfBorrow = async (p: ActionPayload) => answer((ctx) => whatIfBorrow(ctx, str(p, 'borrowerCarNumber'), str(p, 'part')));
export const rovoExplainFault = async (p: ActionPayload) => answer((ctx) => explainFault(ctx, str(p, 'issueKey')));
export const rovoFindRules = async (p: ActionPayload) => {
  try {
    return findRules(str(p, 'topic'));
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};
