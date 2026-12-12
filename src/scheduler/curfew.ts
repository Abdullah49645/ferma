import type { RaceEvent, SessionId } from '../domain/types';
import { rules, type RulesFile } from '../rules/rules';

export type CurfewPeriodId = 'RP1' | 'RP2' | 'RP3';

export interface CurfewWindow {
  id: CurfewPeriodId;
  start: string;
  end: string;
  article: string;
  plain: string;
}

const MIN = 60_000;

/** Resolves an anchor like "FP1.start", "FP2.end" or "Sprint.formationLap" against the timetable. */
function anchorMs(event: RaceEvent, anchor: string): number | null {
  const [sessionId, edge] = anchor.split('.') as [SessionId, string];
  const s = event.sessions.find((x) => x.id === sessionId);
  if (!s) return null;
  // The timetable has no separate formation-lap time; the session start stands for it.
  return Date.parse(edge === 'end' ? s.end : s.start);
}

/**
 * Restricted Periods (B9.5.1) for an event, in UTC. Grace windows (B9.5.2) allow no work, so a window
 * is the whole period. RP3 starts at the earlier of its nominal start and the gap limit after FP2/SQ.
 */
export function curfewWindows(event: RaceEvent, r: RulesFile = rules): CurfewWindow[] {
  const out: CurfewWindow[] = [];
  for (const p of r.curfew.periods) {
    if (!(p.formats as string[]).includes(event.format)) continue;
    const startAnchor = anchorMs(event, p.start.anchor);
    const endAnchor = anchorMs(event, p.end.anchor);
    if (startAnchor === null || endAnchor === null) continue;
    let start = startAnchor + p.start.offsetMin * MIN;
    const gap = 'maxUnrestrictedGapMin' in p ? p.maxUnrestrictedGapMin : undefined;
    if (gap) {
      const from = anchorMs(event, gap.from);
      if (from !== null) start = Math.min(start, from + gap.minutes * MIN);
    }
    out.push({
      id: p.id as CurfewPeriodId,
      start: new Date(start).toISOString(),
      end: new Date(endAnchor + p.end.offsetMin * MIN).toISOString(),
      article: p.article,
      plain: p.plain,
    });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
