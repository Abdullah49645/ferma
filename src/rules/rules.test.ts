import { describe, expect, it } from 'vitest';
import { curfewExceptionsFor, rules, summarizeRules } from './rules';

/** Walks the rules file and returns the JSON path of every object that looks like a rule
 *  (has a "plain" description) but lacks an "article" reference. */
function rulesMissingArticle(node: unknown, path = '$'): string[] {
  if (Array.isArray(node)) return node.flatMap((n, i) => rulesMissingArticle(n, `${path}[${i}]`));
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const own = 'plain' in obj && !(typeof obj.article === 'string' && obj.article.length > 0) ? [path] : [];
    return own.concat(Object.entries(obj).flatMap(([k, v]) => rulesMissingArticle(v, `${path}.${k}`)));
  }
  return [];
}

describe('FIA rules file', () => {
  it('gives every rule an article reference', () => {
    expect(rulesMissingArticle(rules)).toEqual([]);
  });

  it('gives every ambiguity an article and an interpretation', () => {
    for (const a of rules.ambiguities) {
      expect(a.article, a.id).toBeTruthy();
      expect(a.interpretationUsed, a.id).toBeTruthy();
    }
  });

  it('only references ambiguities that exist', () => {
    const ids = new Set(rules.ambiguities.map((a) => a.id));
    const refs = JSON.stringify(rules).match(/AMB-[A-Z0-9.-]+/g) ?? [];
    for (const ref of refs) expect(ids.has(ref), ref).toBe(true);
  });

  it('only references evidence that exists', () => {
    const ids = new Set(rules.evidence.map((e) => e.id));
    const refs = JSON.stringify(rules).match(/"EV-[A-Z0-9-]+"/g) ?? [];
    for (const ref of refs) expect(ids.has(ref.replaceAll('"', '')), ref).toBe(true);
  });

  it('marks every ambiguity with a status, and open ones as needing a decision', () => {
    for (const a of rules.ambiguities) {
      expect(['open', 'resolved', 'decided', 'noted'], a.id).toContain(a.status);
      expect(a.needsDecision, a.id).toBe(a.status === 'open');
    }
  });

  it('has the 2026 curfew exception counts from B9.5.3', () => {
    expect(curfewExceptionsFor(2026)).toEqual({ RP1: 6, RP2: 5, RP3: 4 });
  });

  it('defines RP1 and RP2 relative to FP1', () => {
    const [rp1, rp2] = rules.curfew.periods;
    expect([rp1.start.offsetMin, rp1.end.offsetMin]).toEqual([-42 * 60, -29 * 60]);
    expect([rp2.start.offsetMin, rp2.end.offsetMin]).toEqual([-18 * 60, -4 * 60]);
  });

  it('summarizes version and open decisions', () => {
    const s = summarizeRules();
    expect(s.version).toBe(rules.rulesFileVersion);
    expect(s.openAmbiguities).toBe(rules.ambiguities.filter((a) => a.status === 'open').length);
  });
});
