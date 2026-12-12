import type { DemoWeekend, Fault, Severity } from '../domain/types';

/** A JSM request as the intake sees it: plain text only. */
export interface IncomingRequest {
  issueKey: string;
  projectKey: string;
  summary: string;
  description: string;
  createdAt: string;
}

export type ParseResult = { ok: true; fault: Fault } | { ok: false; reason: string };

const SEVERITIES: Severity[] = ['critical', 'major', 'minor'];
const CAUSES: Fault['cause'][] = ['barrier_contact', 'car_contact', 'off_track', 'track_hazard', 'wear', 'failure'];

/**
 * Turns a fault request into a Ferma fault, deterministically (no LLM): field lines written by Ferma
 * ("Car: 23", "Fault type: Floor damage", "Severity: major", "Cause: off track") win; otherwise the car
 * number and fault type are read from the text by keywords. A request that names no known car or fault
 * type is not guessed at: the reason is returned so the board can show it for triage.
 */
export function parseFaultRequest(req: IncomingRequest, w: DemoWeekend, now: string): ParseResult {
  const text = `${req.summary}\n${req.description}`;
  const field = (name: string) => text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, 'im'))?.[1];

  const carNumber = Number(field('Car') ?? text.match(/\bcar\s*#?\s*(\d{1,3})\b/i)?.[1] ?? NaN);
  const car = w.cars.find((c) => c.number === carNumber);
  if (!car) return { ok: false, reason: `No car of ours is named (cars ${w.cars.map((c) => c.number).join(' and ')}).` };

  const typeField = field('Fault type')?.toLowerCase();
  const lower = ` ${text.toLowerCase().replace(/[^a-z0-9-]+/g, ' ')} `;
  const byField = typeField ? w.faultTypes.find((t) => t.name.toLowerCase() === typeField) : undefined;
  // Keyword match: the fault type whose keywords hit most, longest keyword first on a tie, then list order.
  const scored = w.faultTypes
    .map((t, i) => {
      const hits = (t.keywords ?? []).filter((k) => lower.includes(` ${k.toLowerCase()} `));
      return { t, i, hits: hits.length, longest: Math.max(0, ...hits.map((h) => h.length)) };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.longest - a.longest || a.i - b.i);
  const type = byField ?? scored[0]?.t;
  if (!type) return { ok: false, reason: 'No known fault type is named. Add "Fault type: <name>" to the request.' };

  const part = w.parts.find((p) => p.installedOnCarId === car.id && p.partTypeId === type.partTypeId);
  if (!part) return { ok: false, reason: `Car ${car.number} has no installed ${type.name.toLowerCase()} part on record.` };

  const sevText = (field('Severity') ?? '').toLowerCase();
  const severity = SEVERITIES.find((s) => s === sevText) ?? (/\b(critical|crash|broken|bent|cracked)\b/i.test(text) ? 'critical' : /\bminor\b/i.test(text) ? 'minor' : 'major');
  const causeText = (field('Cause') ?? '').toLowerCase().replace(/\s+/g, '_');
  const cause = CAUSES.find((c) => c === causeText) ?? (/\b(barrier|wall|crash)\b/i.test(text) ? 'barrier_contact' : /\b(contact|collision)\b/i.test(text) ? 'car_contact' : 'failure');

  const summary = req.summary.replace(new RegExp(`^\\s*car\\s*${car.number}\\s*[:\\-–]\\s*`, 'i'), '').trim();
  return {
    ok: true,
    fault: {
      id: `f-jsm-${req.issueKey}`,
      issueKey: req.issueKey,
      carId: car.id,
      partAssetId: part.id,
      faultTypeId: type.id,
      severity,
      summary,
      loggedAt: now,
      status: 'open',
      cause,
    },
  };
}
