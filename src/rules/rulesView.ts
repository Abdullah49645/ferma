import { rules, type RulesFile } from './rules';

/**
 * The Rules screen's content, built from the rules file: every rule in plain words with its FIA article
 * and page, and how Ferma uses it. Judges should be able to check any constraint here.
 */

/** enforced: the scheduler never plans against it. options: the options engine prices it in. reference: shown, not modelled yet. */
export type RuleUsage = 'enforced' | 'options' | 'reference';

export interface RuleItem {
  id: string;
  title: string;
  plain: string;
  article: string;
  page: number | null;
  usage: RuleUsage;
  /** How Ferma uses it, one line. */
  how: string;
  formats?: string[];
  details?: string[];
}

export interface RuleSection {
  id: string;
  title: string;
  summary: string;
  items: RuleItem[];
}

export interface RulesView {
  version: string;
  source: { title: string; issue: number; issueDate: string; url: string; sha256: string; pages: number; previousIssueNote: string };
  sections: RuleSection[];
  ambiguities: { id: string; article: string; issue: string; interpretationUsed: string; status: string; resolution: string | null; evidence: { id: string; event: string; url: string }[] }[];
}

const FORMAT_NAMES: Record<string, string> = { standard: 'Standard weekend', alternative: 'Sprint weekend' };
const offset = (min: number) => `${Math.abs(min) >= 60 ? `${Math.abs(min) / 60} h` : `${Math.abs(min)} min`} ${min < 0 ? 'before' : 'after'}`;

/** "FP1.start" -> "the scheduled start of FP1", from the rules file's own anchor names. */
function anchorName(r: RulesFile, anchor: string): string {
  const name = (r.conventions.anchors as Record<string, string>)[anchor];
  return name ? `the ${name.charAt(0).toLowerCase()}${name.slice(1)}` : anchor;
}

export function buildRulesView(r: RulesFile = rules): RulesView {
  const c = r.curfew;
  const ex = c.exceptions;
  const curfew: RuleSection = {
    id: 'curfew',
    title: 'Curfew (Restricted Periods)',
    summary: c.summary,
    items: [
      ...c.periods.map((p) => ({
        id: `${p.id}-${p.formats.join('-')}`,
        title: p.name,
        plain: p.plain,
        article: p.article,
        page: p.page,
        usage: 'enforced' as const,
        how: 'No job is planned inside this window unless the team applies a curfew exception for it.',
        formats: p.formats.map((f) => FORMAT_NAMES[f] ?? f),
        details: [`Starts ${offset(p.start.offsetMin)} ${anchorName(r, p.start.anchor)}, ends ${offset(p.end.offsetMin)} ${anchorName(r, p.end.anchor)}.`],
      })),
      {
        id: 'grace',
        title: 'Grace windows',
        plain: c.graceWindows.plain,
        article: c.graceWindows.article,
        page: c.graceWindows.page,
        usage: 'enforced',
        how: 'Grace windows give no working time, so the whole Restricted Period is closed to work.',
      },
      {
        id: 'exceptions',
        title: 'Curfew exceptions per season',
        plain: ex.plain,
        article: ex.article,
        page: ex.page,
        usage: 'options',
        how: 'The options engine offers an exception only when a job waits for the curfew and the team has one left; it counts for both cars.',
        details: (['2026', '2027', '2028'] as const).map((y) => {
          const e = ex.perChampionship[y];
          return `${y}: RP1 ${e.RP1}, RP2 ${e.RP2}, RP3 ${e.RP3} (${e.article})`;
        }),
      },
      {
        id: 'no-consecutive',
        title: 'No consecutive exceptions at one event',
        plain: 'Exceptions may not be used consecutively at a single Competition.',
        article: ex.noConsecutiveArticle,
        page: ex.page,
        usage: 'options',
        how: 'An exception is refused when the adjacent period already used one at this event.',
      },
      {
        id: 'breach',
        title: 'Curfew breach',
        plain: c.breachPenalty.plain,
        article: c.breachPenalty.article,
        page: c.breachPenalty.page,
        usage: 'options',
        how: 'Shown as a side effect on the curfew exception option.',
      },
      {
        id: 'supplier',
        title: 'Supplier failure exception',
        plain: c.supplierFailureException.plain,
        article: c.supplierFailureException.article,
        page: c.supplierFailureException.page,
        usage: 'reference',
        how: 'Granted by the Race Director to all teams; nothing for Ferma to plan.',
      },
    ],
  };

  const sealing: RuleSection = {
    id: 'sealing',
    title: 'Overnight sealing',
    summary: r.sealing.summary,
    items: r.sealing.rules.map((s) => ({
      id: s.id,
      title: s.id === 'SEAL-FP2' ? 'Sealing after FP2' : s.id === 'SEAL-SQ' ? 'Sealing after Sprint Qualifying' : 'Sealing after Qualifying',
      plain: s.plain,
      article: s.article,
      page: s.page,
      usage: 'reference' as const,
      how: 'Not modelled yet: the scheduler does not check seal deadlines.',
      formats: s.formats?.map((f) => FORMAT_NAMES[f] ?? f),
    })),
  };

  const rm = r.raceMorning;
  const raceMorning: RuleSection = {
    id: 'race-morning',
    title: 'Race morning',
    summary: rm.summary,
    items: [
      {
        id: 'pit-exit',
        title: 'Ready when the Pit Lane exit opens',
        plain: rm.readyTarget.plain,
        article: rm.readyTarget.article,
        page: rm.readyTarget.page,
        usage: 'options',
        how: `Race targets in the options drawer are the Pit Lane exit opening, ${offset(rm.readyTarget.offsetMin)} the formation lap.`,
      },
      {
        id: 'hard-deadline',
        title: 'Pit Lane exit closes',
        plain: rm.hardDeadline.plain,
        article: rm.hardDeadline.article,
        page: rm.hardDeadline.page,
        usage: 'reference',
        how: 'Ferma aims for the earlier target above.',
      },
    ],
  };

  const pf = r.parcFerme;
  const parcFerme: RuleSection = {
    id: 'parc-ferme',
    title: 'Parc fermé',
    summary: pf.restriction.plain,
    items: [
      ...pf.start.map((s) => ({
        id: s.id,
        title: s.id === 'PF-RACE' ? 'Parc fermé from Qualifying' : 'Parc fermé from Sprint Qualifying',
        plain: `${s.plain} ${s.ifCarNeverLeaves}.`,
        article: s.article,
        page: s.page,
        usage: 'options' as const,
        how: 'Skipping Qualifying flags jobs that run into parc fermé.',
        formats: s.formats.map((f) => FORMAT_NAMES[f] ?? f),
      })),
      { id: 'restriction', title: 'What parc fermé restricts', plain: pf.restriction.plain, article: pf.restriction.article, page: pf.restriction.page, usage: 'options', how: 'Every job template carries its Appendix B2 class: permitted, needs Technical Delegate approval, or not permitted.' },
      ...pf.breachPenalty.map((b, i) => ({
        id: `pf-breach-${i}`,
        title: 'Parc fermé breach',
        plain: `${b.plain}${'when' in b && b.when ? ` (${b.when})` : ''}`,
        article: b.article,
        page: b.page,
        usage: 'options' as const,
        how: 'Shown as a cost when a job that is not parc fermé work would run under parc fermé.',
        formats: b.formats.map((f) => FORMAT_NAMES[f] ?? f),
      })),
      { id: 'td-approval', title: 'Technical Delegate approval', plain: pf.technicalDelegateApproval.plain, article: pf.technicalDelegateApproval.article, page: pf.technicalDelegateApproval.page, usage: 'options', how: 'Shown as an approval cost.' },
      { id: 'removed-parts', title: 'Removed parts', plain: pf.removedParts.plain, article: pf.removedParts.article, page: pf.removedParts.page, usage: 'reference', how: 'A garage procedure, not a scheduling constraint.' },
      { id: 'different-design', title: 'Different-design bodywork', plain: pf.differentDesignBodyworkAllowance.plain, article: pf.differentDesignBodyworkAllowance.article, page: pf.differentDesignBodyworkAllowance.page, usage: 'reference', how: 'Not tracked yet.' },
    ],
  };

  const permitted: RuleSection = {
    id: 'appendix-b2',
    title: 'Appendix B2: parc fermé permitted works',
    summary: pf.permittedWorks.summary,
    items: pf.permittedWorks.items.map((i) => ({
      id: i.id,
      title: `${i.id.replace('B2-', '§')} · ${i.category.replace(/([A-Z])/g, ' $1').toLowerCase()}`,
      plain: i.plain,
      article: i.article,
      page: i.page,
      usage: 'options' as const,
      how: 'Job templates reference this item when the work is allowed under parc fermé.',
    })),
  };

  const spare: RuleSection = {
    id: 'spare-chassis',
    title: 'Spare chassis',
    summary: r.spareChassis.summary,
    items: r.spareChassis.rules.map((s) => ({
      id: s.id,
      title: s.id.replace(/^CHASSIS-|^NO-/, '').toLowerCase().replace(/-/g, ' ').replace(/^\w/, (x) => x.toUpperCase()),
      plain: s.plain,
      article: s.article,
      page: s.page,
      usage: s.id === 'CHASSIS-DEFINITION' ? ('reference' as const) : ('options' as const),
      how: s.id === 'CHASSIS-DEFINITION' ? 'Definition used by the rules above.' : 'Priced into the spare chassis option.',
      formats: 'formats' in s && s.formats ? s.formats.map((f) => FORMAT_NAMES[f] ?? f) : undefined,
    })),
  };

  const pitLane: RuleSection = {
    id: 'pit-lane',
    title: 'Pit Lane start',
    summary: 'What a pit-lane start means for the car.',
    items: [{ id: 'pit-lane-start', title: 'Starting from the Pit Lane', plain: r.pitLaneStart.plain, article: r.pitLaneStart.article, page: r.pitLaneStart.page, usage: 'reference', how: 'The consequence of several breaches above.' }],
  };

  const evidence = new Map(r.evidence.map((e) => [e.id, e]));
  return {
    version: r.rulesFileVersion,
    source: {
      title: r.source.title,
      issue: r.source.issue,
      issueDate: r.source.issueDate,
      url: r.source.url,
      sha256: r.source.sha256,
      pages: r.source.pages,
      previousIssueNote: r.source.previousIssueChecked.note,
    },
    sections: [curfew, sealing, raceMorning, parcFerme, permitted, spare, pitLane],
    ambiguities: r.ambiguities.map((a) => ({
      id: a.id,
      article: a.article,
      issue: a.issue,
      interpretationUsed: a.interpretationUsed,
      status: a.status,
      resolution: 'resolution' in a ? (a.resolution as string) : null,
      evidence: ('evidenceRefs' in a ? (a.evidenceRefs as string[]) : []).map((id) => {
        const e = evidence.get(id)!;
        return { id, event: e.event, url: e.url };
      }),
    })),
  };
}
