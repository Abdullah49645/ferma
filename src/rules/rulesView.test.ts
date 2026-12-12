import { describe, expect, it } from 'vitest';
import { rules } from './rules';
import { buildRulesView } from './rulesView';

const view = buildRulesView();
const all = view.sections.flatMap((s) => s.items);

describe('rules view', () => {
  it('shows the rules file version and source', () => {
    expect(view.version).toBe(rules.rulesFileVersion);
    expect(view.source.url).toMatch(/^https:\/\/www\.fia\.com\/.+\.pdf$/);
    expect(view.source.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives every rule an article, a page and a usage', () => {
    for (const i of all) {
      expect(i.article, i.id).toBeTruthy();
      expect(i.page, i.id).toBeGreaterThan(0);
      expect(['enforced', 'options', 'reference']).toContain(i.usage);
      expect(i.how, i.id).toBeTruthy();
    }
  });

  it('includes every curfew period, sealing rule, spare chassis rule and Appendix B2 item from the file', () => {
    const ids = new Set(all.map((i) => i.id));
    for (const p of rules.curfew.periods) expect(ids.has(`${p.id}-${p.formats.join('-')}`), p.id).toBe(true);
    for (const s of rules.sealing.rules) expect(ids.has(s.id), s.id).toBe(true);
    for (const s of rules.spareChassis.rules) expect(ids.has(s.id), s.id).toBe(true);
    for (const b of rules.parcFerme.permittedWorks.items) expect(ids.has(b.id), b.id).toBe(true);
  });

  it('marks the curfew periods as enforced by the scheduler and sealing as reference only', () => {
    expect(view.sections.find((s) => s.id === 'curfew')!.items.filter((i) => i.id.startsWith('RP')).every((i) => i.usage === 'enforced')).toBe(true);
    expect(view.sections.find((s) => s.id === 'sealing')!.items.every((i) => i.usage === 'reference')).toBe(true);
  });

  it('writes window anchors in plain words', () => {
    const rp1 = view.sections[0].items.find((i) => i.id.startsWith('RP1'))!;
    expect(rp1.details).toEqual(['Starts 42 h before the scheduled start of FP1, ends 29 h before the scheduled start of FP1.']);
  });

  it('lists every ambiguity with its interpretation and evidence links', () => {
    expect(view.ambiguities.map((a) => a.id)).toEqual(rules.ambiguities.map((a) => a.id));
    for (const a of view.ambiguities) {
      expect(a.interpretationUsed, a.id).toBeTruthy();
      for (const e of a.evidence) expect(e.url, e.id).toMatch(/^https:\/\//);
    }
  });
});
