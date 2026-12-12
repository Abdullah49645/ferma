import { describe, expect, it } from 'vitest';
import type { FaultType, HistoricalJob } from '../domain/types';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { describeEstimate, learnDurations, percentile } from './learned';
import { schedule } from './schedule';

const ft: FaultType = {
  id: 'ft-x',
  name: 'X',
  partTypeId: 'pt-x',
  jobs: [
    { key: 'a', name: 'A', durationMin: 45, skill: 'general', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: { kind: 'permitted', b2ItemId: 'B2-1.1' } },
    { key: 'b', name: 'B', durationMin: 20, skill: 'general', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: { kind: 'permitted', b2ItemId: 'B2-1.1' } },
  ],
};
const hist = (jobKey: string, mins: number[]): HistoricalJob[] =>
  mins.map((actualMin, i) => ({ faultTypeId: 'ft-x', jobKey, eventId: `ev-${i}`, carId: 'car-2', actualMin, resolvedAt: '2026-06-01T10:00:00.000Z' }));

describe('learned durations', () => {
  it('interpolates percentiles like a spreadsheet', () => {
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 50], 80)).toBe(42);
    expect(percentile([7], 80)).toBe(7);
  });

  it('plans to the 80th percentile once there are five past jobs, and keeps the template below that', () => {
    const e = learnDurations([ft], [...hist('a', [31, 52, 36, 38, 40, 35, 44, 39, 33, 37, 41, 38]), ...hist('b', [18, 19, 17, 21])]);
    expect(e['ft-x/a']).toMatchObject({ source: 'learned', minutes: 41, samples: 12, templateMin: 45, range: { min: 31, max: 52 } });
    expect(e['ft-x/b']).toMatchObject({ source: 'template', minutes: 20, samples: 4, range: null });
    expect(describeEstimate(e['ft-x/a'])).toBe('Learned from 12 similar faults: 41 min (range 31 to 52)');
    expect(describeEstimate(e['ft-x/b'])).toBe('Template: 20 min (only 4 past jobs, needs 5)');
  });

  it('is deterministic: history order does not change the estimate', () => {
    const xs = [31, 52, 36, 38, 40, 35, 44];
    expect(learnDurations([ft], hist('a', xs))).toEqual(learnDurations([ft], hist('a', [...xs].reverse())));
  });

  it('feeds the scheduler, which records the source on every job; an applied option still wins', () => {
    const w = generateDemoWeekend();
    const plan = schedule(w);
    const fit = plan.jobs.find((j) => j.id === 'f-sat-02/floor-fit')!;
    expect(fit).toMatchObject({ durationMin: 37, duration: { source: 'learned', templateMin: 35, samples: 13 } });
    expect(plan.jobs.find((j) => j.id === 'f-sat-01/susp-replace')!.duration).toMatchObject({ source: 'template', samples: 4 });
    const forced = schedule(w, { durations: { 'ft-floor/floor-fit': 30 } }).jobs.find((j) => j.id === 'f-sat-02/floor-fit')!;
    expect(forced).toMatchObject({ durationMin: 30, duration: { source: 'override' } });
    // Without history the scheduler falls back to the templates.
    expect(schedule({ ...w, history: [] }).jobs.find((j) => j.id === 'f-sat-02/floor-fit')!.durationMin).toBe(35);
  });
});
