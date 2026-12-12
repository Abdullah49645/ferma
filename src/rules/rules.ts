import rulesJson from './fia-2026-sporting.json';

export type RulesFile = typeof rulesJson;

export const rules: RulesFile = rulesJson;

export interface RulesSummary {
  version: string;
  sourceTitle: string;
  sourceIssue: number;
  sourceUrl: string;
  openAmbiguities: number;
}

export function summarizeRules(r: RulesFile = rules): RulesSummary {
  return {
    version: r.rulesFileVersion,
    sourceTitle: r.source.title,
    sourceIssue: r.source.issue,
    sourceUrl: r.source.url,
    openAmbiguities: r.ambiguities.filter((a) => a.needsDecision).length,
  };
}

/** Curfew exceptions allowed per Restricted Period for a given championship year. */
export function curfewExceptionsFor(year: 2026 | 2027 | 2028): { RP1: number; RP2: number; RP3: number } {
  const { RP1, RP2, RP3 } = rules.curfew.exceptions.perChampionship[year];
  return { RP1, RP2, RP3 };
}
