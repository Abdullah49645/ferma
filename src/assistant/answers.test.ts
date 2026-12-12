import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { carOptions, explainFault, findRules, weekendStatus, whatIfBorrow, type Ctx } from './answers';

const w = generateDemoWeekend();
const issueKeys: Record<string, string> = { 'f-sat-01': 'FRM-1', 'f-sat-02': 'FRM-2', 'f-sat-03': 'FRM-3', 'f-sat-04': 'FRM-4' };
const ctx: Ctx = { w: { ...w, faults: w.faults.map((f) => ({ ...f, issueKey: issueKeys[f.id] ?? f.issueKey })) }, choices: {}, state: null };

describe('Rovo answers', () => {
  it('reports both cars from the scheduler: car 23 misses Q by 18 minutes', () => {
    const s = weekendStatus(ctx);
    expect(s.cars.find((c) => c.car === 23)).toMatchObject({ headroom: '−18 min', makesNextSession: false, nextSession: 'Qualifying at Sat 16:00' });
    expect(s.cars.find((c) => c.car === 2)!.makesNextSession).toBe(true);
    expect(s.summary).toMatch(/Car 23: −18 min to Qualifying at Sat 16:00, ready Sat 16:18\. Misses it\./);
    expect(s.curfewExceptionsLeft.RP1).toMatch(/^\d of \d$/);
  });

  it('lists car 23 options with the borrow recommended and FIA articles on rule costs', () => {
    const o = carOptions(ctx, '23');
    expect(o.recommendation).toBe("Borrow car 2's spare floor assembly: +6 min to Qualifying at Sat 16:00.");
    const chassis = o.options.find((x) => /spare chassis/i.test(x.title))!;
    expect(chassis.costs.some((c) => /\(FIA B\d/.test(c))).toBe(true);
  });

  it("answers the trade-off: car 23 takes car 2's floor, car 2 keeps its headroom but loses cover", () => {
    const r = whatIfBorrow(ctx, 23, 'spare floor');
    expect(r.possible).toBe(true);
    expect(r.cars).toEqual([
      expect.objectContaining({ car: 2, before: r.cars![0].after }),
      expect.objectContaining({ car: 23, before: '−18 min', after: '+6 min' }),
    ]);
    expect(r.answer).toMatch(/^If car 23 takes car 2's spare floor assembly: car 23 goes from −18 min to \+6 min; car 2 stays at .+ Car 2 has no spare floor assembly until 14:56/);
  });

  it('says plainly when there is nothing to borrow', () => {
    expect(whatIfBorrow(ctx, 2, 'floor')).toMatchObject({ possible: false });
    expect(() => whatIfBorrow(ctx, 23, 'teapot')).toThrow(/No part type matches/);
    expect(() => carOptions(ctx, 7)).toThrow(/There is no car 7/);
  });

  it('explains a fault: jobs, mechanics, why and the learned duration', () => {
    const f = explainFault(ctx, 'frm-2');
    expect(f.car).toBe(23);
    const fit = f.jobs.find((j) => j.job === 'Fit replacement floor')!;
    expect(fit).toMatchObject({ onCriticalPath: true, why: 'Waiting for floor assembly spare (in transit), ETA 14:56' });
    expect(fit.duration).toMatch(/^Learned from \d+ similar faults: 37 min/);
  });

  it('finds rules by topic or article, always with the article', () => {
    const r = findRules('curfew exceptions');
    expect(r.rules.length).toBeGreaterThan(0);
    for (const x of r.rules) expect(x.article).toMatch(/^FIA [A-Z]/);
    expect(findRules('B9.5.1a').rules[0].article).toMatch(/B9\.5\.1a/);
  });
});
