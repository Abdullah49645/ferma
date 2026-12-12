import { describe, expect, it } from 'vitest';
import { rules } from '../rules/rules';
import { generateDemoWeekend } from './generateWeekend';
import { learnDurations } from '../scheduler/learned';

const w = generateDemoWeekend();
const minutesBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;

describe('demo weekend generator', () => {
  it('is deterministic for a seed', () => {
    expect(JSON.stringify(generateDemoWeekend())).toBe(JSON.stringify(w));
    expect(JSON.stringify(generateDemoWeekend(7))).not.toBe(JSON.stringify(w));
  });

  it('only uses the fictional team and cars 2 and 23', () => {
    expect(w.team.name).toBe('Meridian Racing');
    expect(w.cars.map((c) => c.number)).toEqual([2, 23]);
  });

  it('keeps every reference valid', () => {
    const ids = (xs: { id: string }[]) => new Set(xs.map((x) => x.id));
    const cars = ids(w.cars), parts = ids(w.parts), types = ids(w.faultTypes), partTypes = ids(w.partTypes);
    const mechanics = ids(w.mechanics), chassis = ids(w.chassis);
    for (const c of w.cars) {
      expect(chassis.has(c.chassisId)).toBe(true);
      c.mechanicIds.forEach((m) => expect(mechanics.has(m)).toBe(true));
    }
    for (const f of w.faults) {
      expect(cars.has(f.carId), f.id).toBe(true);
      expect(parts.has(f.partAssetId), f.id).toBe(true);
      expect(types.has(f.faultTypeId), f.id).toBe(true);
    }
    for (const p of w.parts) expect(partTypes.has(p.partTypeId)).toBe(true);
    for (const h of w.history) expect(types.has(h.faultTypeId)).toBe(true);
  });

  it('gives every job resolvable predecessors and a skill some mechanic has', () => {
    const skills = new Set(w.mechanics.flatMap((m) => m.skills));
    for (const ft of w.faultTypes) {
      const own = new Set(ft.jobs.map((j) => j.key));
      for (const job of ft.jobs) {
        expect(skills.has(job.skill), `${ft.id}/${job.key}`).toBe(true);
        for (const pred of job.predecessors) {
          if (pred.includes('/')) {
            const [otherFt, otherJob] = pred.split('/');
            const other = w.faultTypes.find((f) => f.id === otherFt);
            expect(other?.jobs.some((j) => j.key === otherJob), pred).toBe(true);
          } else {
            expect(own.has(pred), pred).toBe(true);
          }
        }
      }
    }
  });

  it('links parc fermé classes to real Appendix B2 items', () => {
    const b2 = new Set(rules.parcFerme.permittedWorks.items.map((i) => i.id));
    for (const ft of w.faultTypes)
      for (const job of ft.jobs) {
        const pf = job.parcFerme;
        if (pf.kind === 'permitted' || (pf.kind === 'needs_td_approval' && pf.b2ItemId)) {
          expect(b2.has(pf.b2ItemId!), `${ft.id}/${job.key} -> ${pf.b2ItemId}`).toBe(true);
        }
      }
  });

  it('schedules Qualifying 2 to 3 hours after FP3 ends (B2.4.1)', () => {
    const fp3 = w.event.sessions.find((s) => s.id === 'FP3')!;
    const q = w.event.sessions.find((s) => s.id === 'Q')!;
    const gap = minutesBetween(fp3.end, q.start);
    expect(gap).toBeGreaterThanOrEqual(120);
    expect(gap).toBeLessThanOrEqual(180);
  });

  it('has learned-duration history for every fault type', () => {
    for (const ft of w.faultTypes) expect(w.history.some((h) => h.faultTypeId === ft.id), ft.id).toBe(true);
  });

  /**
   * Hand-checked demo story with learned durations, ignoring mechanic contention (car 23 has enough crew):
   * strip 19 -> floor off 23 -> suspension 45 (template: too few past jobs) = 87 min; floor fit waits for a
   * spare floor; fit 37, alignment 30, fire-up 15 = 82 min.
   * Own floor arrives at +111: ready +193 vs Q at +175 = -18. Car 2's floor (garage, now): ready +169 = +6.
   */
  it('produces the demo story numbers on the critical path', () => {
    const q = w.event.sessions.find((s) => s.id === 'Q')!;
    const toQ = minutesBetween(w.now, q.start);
    const learned = learnDurations(w.faultTypes, w.history);
    const job = (ft: string, key: string) => learned[`${ft}/${key}`].minutes;
    const beforeFloorFit = job('ft-floor', 'strip') + job('ft-floor', 'floor-off') + job('ft-rear-susp', 'susp-replace');
    const afterFloorFit = job('ft-floor', 'floor-fit') + job('ft-rear-susp', 'alignment') + job('ft-rear-susp', 'fire-up');
    const floorEta = (coverFor: string) =>
      minutesBetween(w.now, w.parts.find((p) => p.partTypeId === 'pt-floor' && p.coverForCarId === coverFor)!.availableAt);

    const ownReady = Math.max(beforeFloorFit, floorEta('car-23')) + afterFloorFit;
    const borrowedReady = Math.max(beforeFloorFit, floorEta('car-2')) + afterFloorFit;
    expect(toQ - ownReady).toBe(w.expectedDemoOutcome.headroomOnCurrentPlanMin);
    expect(toQ - borrowedReady).toBe(w.expectedDemoOutcome.headroomIfBorrowingSpareFloorMin);
  });
});
