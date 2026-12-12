import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { curfewWindows } from '../scheduler/curfew';
import { schedule } from '../scheduler/schedule';
import rulesJson from '../rules/fia-2026-sporting.json';
import { repairOptions, type OptionsInput } from './options';

const w = generateDemoWeekend();
const input: OptionsInput = { ...w, season: w.event.season, curfewExceptionsUsed: w.team.curfewExceptionsUsed, spareChassisBuildMin: w.team.spareChassisBuildMin };
const at = (base: string, min: number) => new Date(Date.parse(base) + min * 60_000).toISOString();
const byKind = (opts: ReturnType<typeof repairOptions>, kind: string) => opts.find((o) => o.kind === kind)!;

describe('options for car 23 in the demo', () => {
  const opts = repairOptions(input, 'car-23');

  it('lists the current plan first, then the recommendation', () => {
    expect(opts[0]).toMatchObject({ kind: 'current', headroomMin: -18, makesNextSession: false });
    expect(opts[0].costs[0].text).toBe('Misses the start of Q by 18 min');
    expect(opts[1]).toMatchObject({ kind: 'borrow_spare', recommended: true });
    expect(opts.filter((o) => o.recommended)).toHaveLength(1);
  });

  it('borrowing car 2\'s spare floor makes Q with 6 minutes, and car 2 is uncovered until the in-transit floor lands', () => {
    const borrow = byKind(opts, 'borrow_spare');
    expect(borrow).toMatchObject({ headroomMin: w.expectedDemoOutcome.headroomIfBorrowingSpareFloorMin, makesNextSession: true, costs: [] });
    expect(borrow.title).toBe("Borrow car 2's spare floor assembly");
    expect(borrow.sideEffects[0].text).toMatch(/^Car 2 has no spare floor assembly until 14:56 \(MR26-FL-100-\d+ in transit becomes its cover\)$/);
    // Applying it reproduces the same plan.
    expect(schedule(input, borrow.scheduleOptions).cars.find((c) => c.carId === 'car-23')!.headroomMin).toBe(6);
  });

  it('spare chassis misses Qualifying (B3.1.3a) and needs TD approval (B8.1.1)', () => {
    const sc = byKind(opts, 'spare_chassis');
    expect(sc.available).toBe(true);
    expect(sc.makesNextSession).toBe(false);
    expect(sc.target).toMatchObject({ id: 'Race', label: 'Race: Pit Lane exit opens' });
    expect(sc.target!.start).toBe(at(w.event.sessions.find((s) => s.id === 'Race')!.start, -40));
    expect(sc.costs.map((c) => c.article)).toEqual(['B3.1.3a', 'B2.4.3b', 'B8.1.1']);
    expect(sc.readyAt).toBe(at(w.now, w.team.spareChassisBuildMin));
  });

  it('a curfew exception is offered but unavailable: no Restricted Period before Q', () => {
    const cx = byKind(opts, 'curfew_exception');
    expect(cx.available).toBe(false);
    expect(cx.unavailableReason).toMatch(/No Restricted Period between now and Q/);
    expect(opts[opts.length - 1]).toBe(cx);
  });

  it('skipping Q leaves a qualifying penalty and flags work that runs into parc fermé', () => {
    const skip = byKind(opts, 'skip_session');
    expect(skip.title).toBe('Skip Q, repair for the Race');
    expect(skip.costs.map((c) => c.kind)).toEqual(['session_missed', 'grid', 'approval']);
    expect(skip.costs[2].text).toMatch(/set-up and alignment check/);
    expect(skip.sideEffects[0].article).toBe('B3.5.1b');
  });

  it('every cost and side effect that cites a rule cites one from the rules file', () => {
    const json = JSON.stringify(rulesJson);
    for (const o of opts) for (const x of [...o.costs, ...o.sideEffects]) if (x.article) expect(json, x.article).toContain(`"${x.article}"`);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(repairOptions(input, 'car-23'))).toBe(JSON.stringify(opts));
  });
});

describe('options rules', () => {
  it('recommends keeping the plan when the car already makes it', () => {
    const opts = repairOptions(input, 'car-2');
    expect(opts[0]).toMatchObject({ kind: 'current', recommended: true, makesNextSession: true });
    expect(opts.some((o) => o.kind === 'borrow_spare')).toBe(false);
  });

  /** Faults logged the evening before FP3, just before RP3: the repair runs into the curfew. */
  const evening = () => {
    const rp3 = curfewWindows(w.event).find((c) => c.id === 'RP3')!;
    const now = at(rp3.start, -60);
    const faults = w.faults.map((f) => (f.status === 'open' ? { ...f, loggedAt: at(now, -5) } : f));
    const parts = w.parts.map((p) => (p.installedOnCarId ? p : { ...p, availableAt: now }));
    return { ...input, now, faults, parts };
  };

  it('offers a curfew exception when a job waits for the curfew, and counts the team allowance', () => {
    const opts = repairOptions(evening(), 'car-23');
    const cx = byKind(opts, 'curfew_exception');
    expect(cx.available).toBe(true);
    expect(cx.id).toBe('curfew_exception:RP3');
    expect(cx.costs[0]).toMatchObject({ kind: 'curfew_exception', article: 'B9.5.3', text: 'Uses 1 of 2 RP3 exceptions left this season (counts for the whole team)' });
    const before = byKind(opts, 'current');
    expect(Date.parse(cx.readyAt!)).toBeLessThan(Date.parse(before.readyAt!));
  });

  it('refuses an exception when none are left or the adjacent period used one at this event', () => {
    const none = byKind(repairOptions({ ...evening(), curfewExceptionsUsed: { RP1: 0, RP2: 0, RP3: 4 } }, 'car-23'), 'curfew_exception');
    expect(none.available).toBe(false);
    expect(none.unavailableReason).toMatch(/No RP3 exceptions left this season \(4 allowed/);
    const consecutive = byKind(repairOptions({ ...evening(), exceptionsUsedThisEvent: ['RP2'] }, 'car-23'), 'curfew_exception');
    expect(consecutive.available).toBe(false);
    expect(consecutive.unavailableReason).toMatch(/RP2 exception was already used at this event/);
  });

  it('has no borrow option when the other car has no cover spare to lend', () => {
    const parts = w.parts.filter((p) => !(p.partTypeId === 'pt-floor' && p.coverForCarId === 'car-2'));
    expect(repairOptions({ ...input, parts }, 'car-23').some((o) => o.kind === 'borrow_spare')).toBe(false);
  });
});
