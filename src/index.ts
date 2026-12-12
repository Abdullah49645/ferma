import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { enc, forgeClient } from './atlassian/client';
import type { DemoWeekend } from './domain/types';
import { summarizeRules } from './rules/rules';
import { appliedComment, mergeChoices, optionsFor, type AppliedChoice, type Choices } from './options/applied';
import { schedule } from './scheduler/schedule';
import type { Plan } from './scheduler/types';
import { chooseFaultProject, listServiceProjects, NeedsProjectError, runSeedStep, STEPS, type SeedState } from './seed/seedDemo';

const KEYS = { seed: 'seed:state', weekend: 'demo:weekend', clock: 'demo:clock', faultProject: 'settings:faultProjectKey', choices: 'plan:choices', log: 'plan:log' } as const;

interface DemoClock {
  /** Demo time at the moment the demo was loaded. */
  demoStart: string;
  /** Real time at that moment. */
  realStart: string;
}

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
      },
    });
  } catch (e) {
    // Errors thrown from a resolver lose their type in the UI; return this one as data so the UI can show the picker.
    if (e instanceof NeedsProjectError) return { needsProject: true, message: e.message };
    throw e;
  }
});

/**
 * The current plan, with every applied option in force. Until live re-planning lands it is made at the
 * moment the demo faults came in (the demo clock's start), so it does not drift as the clock runs.
 */
const planFor = (w: DemoWeekend, choices: Choices): Plan => schedule({ ...w, now: w.now }, mergeChoices(choices));

const demoNowOf = (clock: DemoClock) => new Date(Date.parse(clock.demoStart) + (Date.now() - Date.parse(clock.realStart))).toISOString();

resolver.define('getWeekendSummary', async () => {
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  const clock = await kvs.get<DemoClock>(KEYS.clock);
  if (!w || !clock) return null;
  const demoNow = demoNowOf(clock);
  const choices = (await kvs.get<Choices>(KEYS.choices)) ?? {};
  const plan = planFor(w, choices);
  // A chosen spare chassis or skipped session changes the target, not the jobs: report that option's numbers.
  const carView = (carId: string) => {
    const base = plan.cars.find((p) => p.carId === carId) ?? null;
    const choice = choices[carId];
    if (!base || !choice || (choice.kind !== 'spare_chassis' && choice.kind !== 'skip_session')) return base;
    const o = optionsFor(w, choices, carId).find((x) => x.id === choice.optionId);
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
    expected: w.expectedDemoOutcome,
  };
});

resolver.define('getFaultContext', async ({ context }) => {
  const issue = (context.extension as { issue?: { key?: string } } | undefined)?.issue;
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  const fault = w?.faults.find((f) => f.issueKey === issue?.key) ?? null;
  if (!w || !fault) return { issueKey: issue?.key ?? null, fault, rules: summarizeRules() };
  const plan = planFor(w, (await kvs.get<Choices>(KEYS.choices)) ?? {});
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
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  if (!w) return null;
  const choices = (await kvs.get<Choices>(KEYS.choices)) ?? {};
  return { carId, carNumber: w.cars.find((c) => c.id === carId)?.number, trackTimeZone: w.event.trackTimeZone, options: optionsFor(w, choices, carId) };
});

/**
 * Applies an option for a car: stores it (the plan then runs with it), logs who chose it and when, and
 * writes an internal comment on each of the car's open fault requests.
 */
resolver.define('applyOption', async ({ payload, context }) => {
  const { carId, optionId } = payload as { carId: string; optionId: string };
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  const clock = await kvs.get<DemoClock>(KEYS.clock);
  if (!w || !clock) throw new Error('Load the demo weekend first.');
  const choices = (await kvs.get<Choices>(KEYS.choices)) ?? {};
  const option = optionsFor(w, choices, carId).find((o) => o.id === optionId);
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

export const handler = resolver.getDefinitions();
