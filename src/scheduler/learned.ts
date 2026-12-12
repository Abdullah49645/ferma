/**
 * Learned job durations: replaces a template estimate with what the crew actually took on earlier faults.
 * Pure and deterministic. Once there are enough samples it plans to the 80th percentile of what the crew took:
 * the job is done on time four times in five, which is what a session deadline needs (a median would be
 * late half the time).
 */
import type { FaultType, HistoricalJob, Minutes } from '../domain/types';

export const MIN_SAMPLES = 5;
export const PLAN_PERCENTILE = 80;

export interface DurationEstimate {
  minutes: Minutes;
  source: 'template' | 'learned';
  templateMin: Minutes;
  /** Number of resolved jobs it learned from (0 for template). */
  samples: number;
  range: { min: Minutes; max: Minutes } | null;
}

export type DurationEstimates = Record<string, DurationEstimate>;

/** Linear-interpolated percentile (the same method as most spreadsheets' PERCENTILE.INC). */
export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const pos = (p / 100) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** One estimate per "<faultTypeId>/<jobKey>". */
export function learnDurations(faultTypes: FaultType[], history: HistoricalJob[], minSamples = MIN_SAMPLES): DurationEstimates {
  const byKey = new Map<string, number[]>();
  for (const h of history) {
    const k = `${h.faultTypeId}/${h.jobKey}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(h.actualMin);
  }
  const out: DurationEstimates = {};
  for (const ft of faultTypes) {
    for (const j of ft.jobs) {
      const k = `${ft.id}/${j.key}`;
      const xs = byKey.get(k) ?? [];
      out[k] =
        xs.length >= minSamples
          ? { minutes: Math.round(percentile(xs, PLAN_PERCENTILE)), source: 'learned', templateMin: j.durationMin, samples: xs.length, range: { min: Math.min(...xs), max: Math.max(...xs) } }
          : { minutes: j.durationMin, source: 'template', templateMin: j.durationMin, samples: xs.length, range: null };
    }
  }
  return out;
}

/** The scheduler's `durations` option: only learned entries. */
export const durationsOption = (e: DurationEstimates): Record<string, Minutes> =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v.source === 'learned').map(([k, v]) => [k, v.minutes]));

/** "Template: 45 min" or "Learned from 12 similar faults: 38 min (range 31 to 52)". */
export function describeEstimate(e: DurationEstimate): string {
  if (e.source === 'template') return `Template: ${e.minutes} min${e.samples ? ` (only ${e.samples} past ${e.samples === 1 ? 'job' : 'jobs'}, needs ${MIN_SAMPLES})` : ''}`;
  return `Learned from ${e.samples} similar faults: ${e.minutes} min (range ${e.range!.min} to ${e.range!.max})`;
}
