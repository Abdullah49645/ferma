import type { DemoWeekend, IsoTime } from '../domain/types';
import type { ScheduleOptions } from '../scheduler/types';
import { repairOptions, type OptionKind, type OptionsInput, type RepairOption } from './options';

/** A repair option the team applied for one car, and who chose it when. */
export interface AppliedChoice {
  carId: string;
  optionId: string;
  kind: OptionKind;
  title: string;
  scheduleOptions: ScheduleOptions;
  chosenBy: { accountId: string; displayName: string };
  /** Demo time of the choice (track clock), and real time for the audit trail. */
  chosenAtDemo: IsoTime;
  chosenAtReal: IsoTime;
}

export type Choices = Record<string, AppliedChoice>;

/** Scheduler options for the whole team: every car's applied choice merged. */
export function mergeChoices(choices: Choices, exceptCarId?: string): ScheduleOptions {
  const merged: Required<ScheduleOptions> = { spareAssignments: {}, curfewExceptions: [], durations: {} };
  for (const c of Object.values(choices).sort((a, b) => a.carId.localeCompare(b.carId))) {
    if (c.carId === exceptCarId) continue;
    Object.assign(merged.spareAssignments, c.scheduleOptions.spareAssignments);
    for (const p of c.scheduleOptions.curfewExceptions ?? []) if (!merged.curfewExceptions.includes(p)) merged.curfewExceptions.push(p);
    Object.assign(merged.durations, c.scheduleOptions.durations);
  }
  return merged;
}

export function optionsInputFor(w: DemoWeekend): OptionsInput {
  return {
    ...w,
    season: w.event.season,
    curfewExceptionsUsed: w.team.curfewExceptionsUsed,
    // Weekends stored before the field existed fall back to the demo team's estimate.
    spareChassisBuildMin: w.team.spareChassisBuildMin ?? 360,
  };
}

/**
 * Options for a car given what the team has applied. The car's own choice is left out of the base, so the
 * list always compares every option, including the one in force; `applied` marks it.
 */
export function optionsFor(w: DemoWeekend, choices: Choices, carId: string): (RepairOption & { applied: boolean })[] {
  const own = choices[carId];
  return repairOptions(optionsInputFor(w), carId, mergeChoices(choices, carId)).map((o) => ({
    ...o,
    applied: own ? own.optionId === o.id : o.kind === 'current',
  }));
}

/** Internal comment written to each open fault request of the car when a plan is applied. */
export function appliedComment(o: RepairOption, carNumber: number, who: string, at: string, tz: string): string {
  const time = (t: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(t));
  const head = o.headroomMin === null ? '' : `${o.headroomMin >= 0 ? '+' : '−'}${Math.abs(o.headroomMin)} min`;
  const lines = [
    `Ferma plan applied for car ${carNumber}: ${o.title}.`,
    o.readyAt && o.target ? `Ready ${time(o.readyAt)}, ${head} to ${o.target.label} (${time(o.target.start)}).` : '',
    ...o.costs.map((c) => `Cost: ${c.text}${c.article ? ` (${c.article})` : ''}.`),
    ...o.sideEffects.map((s) => `Side effect: ${s.text}${s.article ? ` (${s.article})` : ''}.`),
    `Chosen by ${who} at ${time(at)} track time.`,
  ];
  return lines.filter(Boolean).join('\n');
}
