import type { IsoTime, Minutes, ParcFermeClass, SessionId, Skill } from '../domain/types';
import type { CurfewPeriodId, CurfewWindow } from './curfew';

/** Why a job could not start earlier. `delayMin` is how long this constraint alone held it back. */
export type Wait =
  | { kind: 'predecessor'; jobId: string; until: IsoTime; delayMin: Minutes }
  | { kind: 'spare'; partId: string; partName: string; location: string; until: IsoTime; delayMin: Minutes }
  | { kind: 'mechanic'; skill: Skill; crew: number; until: IsoTime; delayMin: Minutes }
  | { kind: 'curfew'; periodId: CurfewPeriodId; until: IsoTime; delayMin: Minutes };

export interface SpareUse {
  partId: string;
  serial: string;
  location: string;
  availableAt: IsoTime;
  /** Set when the spare is another car's cover (borrowed). */
  borrowedFromCarId: string | null;
}

export interface ScheduledJob {
  /** "<faultId>/<jobKey>" */
  id: string;
  faultId: string;
  issueKey: string | null;
  carId: string;
  faultTypeId: string;
  jobKey: string;
  name: string;
  skill: Skill;
  crew: number;
  durationMin: Minutes;
  /** Where durationMin comes from: the template, learned from past faults, or set by an option. */
  duration: { source: 'template' | 'learned' | 'override'; templateMin: Minutes; samples: number; range: { min: Minutes; max: Minutes } | null; text: string };
  start: IsoTime;
  end: IsoTime;
  mechanicIds: string[];
  spare: SpareUse | null;
  predecessors: string[];
  /** Constraints that held the job back, longest first. Empty: it starts now. */
  waits: Wait[];
  critical: boolean;
  /** One line, track local time: why the job sits where it does. */
  explanation: string;
  parcFerme: ParcFermeClass;
  /** True when the job had already started and kept its slot from an earlier plan. */
  locked: boolean;
}

export interface UnscheduledJob {
  id: string;
  carId: string;
  name: string;
  reason: string;
}

export interface CarPlan {
  carId: string;
  /** When every open job on the car is done (now, when there are none). */
  readyAt: IsoTime;
  nextSession: { id: SessionId; start: IsoTime } | null;
  /** Next session start minus ready time, minutes. Null when no session is left or a job could not be scheduled. */
  headroomMin: Minutes | null;
  criticalPath: string[];
  criticalPathMin: Minutes;
  /** The single biggest thing holding the car back, one line. */
  blocker: string | null;
  openJobs: number;
}

export interface Plan {
  schedulerVersion: string;
  plannedAt: IsoTime;
  jobs: ScheduledJob[];
  unscheduled: UnscheduledJob[];
  cars: CarPlan[];
  curfewWindows: (CurfewWindow & { excepted: boolean })[];
}

export interface ScheduleOptions {
  /** Force a spare for a job, by job id ("<faultId>/<jobKey>") to part id, e.g. to borrow another car's cover. */
  spareAssignments?: Record<string, string>;
  /** Restricted Periods the team spends an exception on: work may continue through them. */
  curfewExceptions?: CurfewPeriodId[];
  /** Duration per "<faultTypeId>/<jobKey>", replacing the template estimate (learned durations). */
  durations?: Record<string, Minutes>;
  /** Jobs that already started under an earlier plan: they keep their slot, crew and spare when re-planning. */
  locked?: Record<string, LockedJob>;
}

export interface LockedJob {
  start: IsoTime;
  end: IsoTime;
  mechanicIds: string[];
  partId: string | null;
}
