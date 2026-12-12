import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { forgeClient } from './atlassian/client';
import type { DemoWeekend } from './domain/types';
import { summarizeRules } from './rules/rules';
import { runSeedStep, STEPS, type SeedState } from './seed/seedDemo';

const KEYS = { seed: 'seed:state', weekend: 'demo:weekend', clock: 'demo:clock' } as const;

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

resolver.define('seedStep', async ({ context }) => {
  const result = await runSeedStep({
    app: forgeClient('app'),
    user: forgeClient('user'),
    accountId: context.accountId as string,
    load: () => kvs.get<SeedState>(KEYS.seed),
    save: (s) => kvs.set(KEYS.seed, s),
    saveWeekend: async (w) => {
      await kvs.set(KEYS.weekend, w);
      await kvs.set<DemoClock>(KEYS.clock, { demoStart: w.now, realStart: new Date().toISOString() });
    },
  });
  return result;
});

resolver.define('getWeekendSummary', async () => {
  const w = await kvs.get<DemoWeekend>(KEYS.weekend);
  const clock = await kvs.get<DemoClock>(KEYS.clock);
  if (!w || !clock) return null;
  const demoNow = new Date(Date.parse(clock.demoStart) + (Date.now() - Date.parse(clock.realStart))).toISOString();
  return {
    event: { name: w.event.name, trackTimeZone: w.event.trackTimeZone, homeTimeZone: w.event.homeTimeZone, sessions: w.event.sessions },
    team: w.team.name,
    demoNow,
    cars: w.cars.map((c) => ({
      id: c.id,
      number: c.number,
      chassis: w.chassis.find((ch) => ch.id === c.chassisId)?.serial ?? '',
      openFaults: w.faults.filter((f) => f.carId === c.id && f.status !== 'resolved').length,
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
  return { issueKey: issue?.key ?? null, fault, rules: summarizeRules() };
});

export const handler = resolver.getDefinitions();
