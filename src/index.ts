import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { forgeClient } from './atlassian/client';
import type { DemoWeekend } from './domain/types';
import { summarizeRules } from './rules/rules';
import { schedule } from './scheduler/schedule';
import type { Plan } from './scheduler/types';
import { chooseFaultProject, listServiceProjects, NeedsProjectError, runSeedStep, STEPS, type SeedState } from './seed/seedDemo';

const KEYS = { seed: 'seed:state', weekend: 'demo:weekend', clock: 'demo:clock', faultProject: 'settings:faultProjectKey' } as const;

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
 * The current plan. Until live re-planning lands, it is made at the moment the demo faults came in (the demo
 * clock's start), so it does not drift as the clock runs.
 */
const planFor = (w: DemoWeekend): Plan => schedule({ ...w, now: w.now });

resolver.define('getWeekendSummary', async () => {
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  const clock = await kvs.get<DemoClock>(KEYS.clock);
  if (!w || !clock) return null;
  const demoNow = new Date(Date.parse(clock.demoStart) + (Date.now() - Date.parse(clock.realStart))).toISOString();
  const plan = planFor(w);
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
      plan: plan.cars.find((p) => p.carId === c.id) ?? null,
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
  const plan = planFor(w);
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

export const handler = resolver.getDefinitions();
