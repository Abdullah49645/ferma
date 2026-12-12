import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import type { Fault } from '../domain/types';
import { replanState } from './replan';
import { schedule } from './schedule';

const w = generateDemoWeekend();
const at = (base: string, min: number) => new Date(Date.parse(base) + min * 60_000).toISOString();
const car = (p: ReturnType<typeof schedule>, id: string) => p.cars.find((c) => c.carId === id)!;

describe('re-planning', () => {
  const first = schedule(w);

  it('keeps jobs that started and plans the rest from now, giving the same plan when nothing changed', () => {
    const t = at(w.now, 30);
    const state = replanState(first, t);
    expect(Object.keys(state.locked).sort()).toEqual(['f-sat-02/floor-off', 'f-sat-02/strip', 'f-sat-03/fw-replace', 'f-sat-04/borescope', 'f-sat-05/duct-clean']);
    const again = schedule({ ...w, now: t }, { locked: state.locked });
    expect(car(again, 'car-23').headroomMin).toBe(-18);
    for (const j of again.jobs) expect(j.start, j.id).toBe(first.jobs.find((x) => x.id === j.id)!.start);
    expect(again.jobs.find((j) => j.id === 'f-sat-02/strip')!).toMatchObject({ locked: true, explanation: 'Done at 13:24.' });
    expect(again.jobs.find((j) => j.id === 'f-sat-02/floor-off')!.explanation).toBe('In progress since 13:24, done 13:47.');
  });

  it('fits a new fault around work already under way', () => {
    const t = at(w.now, 30);
    const state = replanState(first, t);
    const leak: Fault = {
      id: 'f-jsm-FRM-6',
      issueKey: 'FRM-6',
      carId: 'car-2',
      partAssetId: w.parts.find((p) => p.installedOnCarId === 'car-2' && p.partTypeId === 'pt-hyd-line')!.id,
      faultTypeId: 'ft-hyd-leak',
      severity: 'major',
      summary: 'Hydraulic weep',
      loggedAt: t,
      status: 'open',
      cause: 'failure',
    };
    const p = schedule({ ...w, now: t, faults: [...w.faults, leak] }, { locked: state.locked });
    const leakJobs = p.jobs.filter((j) => j.faultId === leak.id);
    expect(leakJobs.map((j) => j.jobKey)).toEqual(['leak-trace', 'line-replace', 'bleed']);
    expect(leakJobs[0].start).toBe(t);
    // Car 2 has one hydraulics mechanic: learned 18 + 40 + 19 minutes back to back.
    expect(car(p, 'car-2').readyAt).toBe(at(t, 77));
    expect(car(p, 'car-23').headroomMin).toBe(-18);
  });

  it('drops a resolved fault\'s jobs, even locked ones', () => {
    const state = replanState(first, at(w.now, 30));
    const faults = w.faults.map((f) => (f.id === 'f-sat-04' ? { ...f, status: 'resolved' as const } : f));
    const p = schedule({ ...w, now: at(w.now, 30), faults }, { locked: state.locked });
    expect(p.jobs.some((j) => j.faultId === 'f-sat-04')).toBe(false);
  });
});
