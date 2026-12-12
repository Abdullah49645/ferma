import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import type { Fault, FaultType } from '../domain/types';
import { curfewWindows } from './curfew';
import { schedule, type ScheduleInput } from './schedule';

const w = generateDemoWeekend();
const at = (base: string, min: number) => new Date(Date.parse(base) + min * 60_000).toISOString();
const minutesFrom = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;
const car23 = (p: ReturnType<typeof schedule>) => p.cars.find((c) => c.carId === 'car-23')!;
const job = (p: ReturnType<typeof schedule>, id: string) => p.jobs.find((j) => j.id === id)!;
const car2Floor = w.parts.find((p) => p.partTypeId === 'pt-floor' && p.coverForCarId === 'car-2')!;

describe('scheduler on the demo weekend', () => {
  const plan = schedule(w);

  it('reproduces the demo story: car 23 is 18 minutes short of Qualifying', () => {
    expect(car23(plan).nextSession?.id).toBe(w.expectedDemoOutcome.nextSession);
    expect(car23(plan).headroomMin).toBe(w.expectedDemoOutcome.headroomOnCurrentPlanMin);
    expect(plan.unscheduled).toEqual([]);
  });

  it('gets car 23 to Qualifying with 6 minutes in hand by borrowing car 2\'s spare floor', () => {
    const borrowed = schedule(w, { spareAssignments: { 'f-sat-02/floor-fit': car2Floor.id } });
    expect(car23(borrowed).headroomMin).toBe(w.expectedDemoOutcome.headroomIfBorrowingSpareFloorMin);
    expect(job(borrowed, 'f-sat-02/floor-fit').spare?.borrowedFromCarId).toBe('car-2');
  });

  it('never gives a car another car\'s cover spare unless told to', () => {
    expect(job(plan, 'f-sat-02/floor-fit').spare?.partId).not.toBe(car2Floor.id);
    expect(job(plan, 'f-sat-02/floor-fit').spare?.location).toBe('in_transit');
  });

  it('explains the critical wait: the floor spare in transit', () => {
    const fit = job(plan, 'f-sat-02/floor-fit');
    expect(fit.waits[0]).toMatchObject({ kind: 'spare', delayMin: 24 });
    // 12:58 UTC is 14:58 at the track (Europe/Madrid, summer).
    expect(fit.explanation).toBe('Waiting for floor assembly spare (in transit), ETA 14:58');
    expect(car23(plan).blocker).toBe(fit.explanation);
    expect(car23(plan).criticalPath).toEqual(['f-sat-02/floor-fit', 'f-sat-01/alignment', 'f-sat-01/fire-up']);
    expect(plan.jobs.filter((j) => j.critical && j.carId === 'car-23').map((j) => j.id)).toEqual(car23(plan).criticalPath);
  });

  it('follows the hand-checked chain: strip, floor off, suspension, then floor fit at the spare ETA', () => {
    const start = (id: string) => minutesFrom(w.now, job(plan, id).start);
    expect(start('f-sat-02/strip')).toBe(0);
    expect(start('f-sat-02/floor-off')).toBe(20);
    expect(start('f-sat-01/susp-replace')).toBe(44);
    expect(start('f-sat-02/floor-fit')).toBe(113);
    expect(start('f-sat-01/alignment')).toBe(148);
    expect(start('f-sat-01/fire-up')).toBe(178);
    expect(job(plan, 'f-sat-01/susp-replace').explanation).toMatch(/^Waits for remove floor/);
  });

  it('respects skills, crew size and car assignment, and never double-books a mechanic', () => {
    const mech = new Map(w.mechanics.map((m) => [m.id, m]));
    for (const j of plan.jobs) {
      expect(j.mechanicIds).toHaveLength(j.crew);
      for (const id of j.mechanicIds) {
        expect(mech.get(id)!.skills).toContain(j.skill);
        expect([j.carId, null]).toContain(mech.get(id)!.carId);
      }
    }
    for (const m of w.mechanics) {
      const mine = plan.jobs.filter((j) => j.mechanicIds.includes(m.id)).sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 1; i < mine.length; i++) expect(mine[i].start >= mine[i - 1].end, m.id).toBe(true);
    }
  });

  it('starts every job after its predecessors', () => {
    for (const j of plan.jobs) for (const p of j.predecessors) expect(j.start >= job(plan, p).end, `${p} -> ${j.id}`).toBe(true);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(schedule(w))).toBe(JSON.stringify(plan));
    const shuffled = { ...w, faults: [...w.faults].reverse(), mechanics: [...w.mechanics].reverse(), parts: [...w.parts].reverse() };
    expect(JSON.stringify(schedule(shuffled))).toBe(JSON.stringify(plan));
  });

  it('reports a car with nothing open as ready now', () => {
    const quiet = schedule({ ...w, faults: w.faults.filter((f) => f.carId !== 'car-2' || f.status === 'resolved') });
    const car2 = quiet.cars.find((c) => c.carId === 'car-2')!;
    expect(car2).toMatchObject({ readyAt: w.now, openJobs: 0, blocker: null, criticalPath: [] });
    expect(car2.headroomMin).toBe(minutesFrom(w.now, car2.nextSession!.start));
  });
});

/** A small hand-built case: one car, explicit mechanics, to check contention, curfew and missing spares. */
function miniCase(overrides: Partial<ScheduleInput> = {}): ScheduleInput {
  const fp3 = w.event.sessions.find((s) => s.id === 'FP3')!;
  const faultTypes: FaultType[] = [
    {
      id: 'ft-a',
      name: 'A',
      partTypeId: 'pt-sidepod',
      jobs: [{ key: 'fix', name: 'Fix A', durationMin: 30, skill: 'composites', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: { kind: 'not_permitted' } }],
    },
    {
      id: 'ft-b',
      name: 'B',
      partTypeId: 'pt-rear-wing',
      jobs: [{ key: 'fix', name: 'Fix B', durationMin: 20, skill: 'composites', crew: 1, sparePartTypeId: 'pt-rear-wing', predecessors: [], parcFerme: { kind: 'not_permitted' } }],
    },
  ];
  const fault = (id: string, ft: string, severity: Fault['severity']): Fault => ({
    id,
    issueKey: null,
    carId: 'car-23',
    partAssetId: 'pa-x',
    faultTypeId: ft,
    severity,
    summary: id,
    loggedAt: at(fp3.start, -60),
    status: 'open',
    cause: 'wear',
  });
  return {
    now: at(fp3.start, 30),
    event: w.event,
    cars: w.cars.filter((c) => c.id === 'car-23'),
    mechanics: [{ id: 'm-x', name: 'Only composites tech', skills: ['composites'], carId: 'car-23' }],
    faultTypes,
    faults: [fault('f-a', 'ft-a', 'minor'), fault('f-b', 'ft-b', 'critical')],
    parts: [{ id: 'sp-rw', partTypeId: 'pt-rear-wing', serial: 'RW-1', location: 'garage', installedOnCarId: null, availableAt: at(fp3.start, 0), coverForCarId: null }],
    partTypes: w.partTypes,
    ...overrides,
  };
}

describe('scheduler rules', () => {
  it('queues jobs that need the same mechanic, longest chain first, and says why', () => {
    const p = schedule(miniCase());
    expect(minutesFrom(p.plannedAt, job(p, 'f-a/fix').start)).toBe(0);
    const b = job(p, 'f-b/fix');
    expect(minutesFrom(p.plannedAt, b.start)).toBe(30);
    expect(b.waits[0]).toMatchObject({ kind: 'mechanic', skill: 'composites', delayMin: 30 });
    expect(b.explanation).toMatch(/^Waiting for a composites mechanic, free at/);
    expect(car23(p).criticalPath).toEqual(['f-a/fix', 'f-b/fix']);
  });

  it('breaks priority ties by severity', () => {
    const p = schedule(miniCase({ faultTypes: miniCase().faultTypes.map((ft) => ({ ...ft, jobs: ft.jobs.map((j) => ({ ...j, durationMin: 25 })) })) }));
    expect(job(p, 'f-b/fix').start < job(p, 'f-a/fix').start).toBe(true);
  });

  it('does not schedule into a Restricted Period unless an exception is spent', () => {
    const rp3 = curfewWindows(w.event).find((c) => c.id === 'RP3')!;
    const input = miniCase({ now: at(rp3.start, -10) });
    const p = schedule(input);
    const first = p.jobs[0];
    expect(first.start).toBe(rp3.end);
    expect(first.waits[0]).toMatchObject({ kind: 'curfew', periodId: 'RP3' });
    expect(first.explanation).toMatch(/^Curfew \(RP3\) until/);

    const excepted = schedule(input, { curfewExceptions: ['RP3'] });
    expect(excepted.jobs[0].start).toBe(input.now);
    expect(excepted.curfewWindows.find((c) => c.id === 'RP3')?.excepted).toBe(true);
  });

  it('reports jobs it cannot schedule instead of guessing', () => {
    const noSpare = schedule(miniCase({ parts: [] }));
    expect(noSpare.unscheduled).toEqual([expect.objectContaining({ id: 'f-b/fix', reason: expect.stringMatching(/No free Rear wing assembly spare/) })]);
    expect(car23(noSpare).headroomMin).toBeNull();

    const noCrew = schedule(miniCase({ mechanics: [] }));
    expect(noCrew.unscheduled.map((u) => u.id).sort()).toEqual(['f-a/fix', 'f-b/fix']);
    expect(noCrew.unscheduled[0].reason).toMatch(/Needs 1 composites mechanic/);
  });

  it('rejects job templates that form a cycle', () => {
    const cyc = miniCase();
    cyc.faultTypes[0].jobs[0].predecessors = ['ft-b/fix'];
    cyc.faultTypes[1].jobs[0].predecessors = ['ft-a/fix'];
    expect(() => schedule(cyc)).toThrow(/cycle/);
  });

  it('uses learned durations when given', () => {
    const p = schedule(miniCase(), { durations: { 'ft-a/fix': 12 } });
    expect(job(p, 'f-a/fix').durationMin).toBe(12);
  });
});

describe('curfew windows', () => {
  it('places the demo RP3 at FP2 end + 4 h, earlier than FP3 - 14 h (B9.5.1c.i)', () => {
    const fp2 = w.event.sessions.find((s) => s.id === 'FP2')!;
    const fp3 = w.event.sessions.find((s) => s.id === 'FP3')!;
    const rp3 = curfewWindows(w.event).find((c) => c.id === 'RP3')!;
    expect(rp3.start).toBe(at(fp2.end, 240));
    expect(rp3.end).toBe(at(fp3.start, -180));
    expect(curfewWindows(w.event).map((c) => c.id)).toEqual(['RP1', 'RP2', 'RP3']);
  });
});
