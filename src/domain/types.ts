/**
 * Ferma domain model. Pure types, no Forge imports.
 * Times are UTC ISO 8601 strings; durations are integer minutes.
 * In Atlassian: cars, chassis, part assets and spares live in Assets; faults are JSM requests;
 * everything else (templates, mechanics, timetable, plans, history) lives in Forge SQL / storage.
 */

export type IsoTime = string;
export type Minutes = number;

export type Skill = 'composites' | 'suspension' | 'powertrain' | 'electronics' | 'hydraulics' | 'general';

export type SessionId = 'FP1' | 'FP2' | 'FP3' | 'SQ' | 'Sprint' | 'Q' | 'Race';

export type EventFormat = 'standard' | 'alternative';

export interface Session {
  id: SessionId;
  start: IsoTime;
  end: IsoTime;
}

export interface RaceEvent {
  id: string;
  name: string;
  circuit: string;
  /** IANA zone of the track, used for display. */
  trackTimeZone: string;
  /** IANA zone of the team's factory, shown on hover. */
  homeTimeZone: string;
  format: EventFormat;
  sessions: Session[];
  /** Championship year, selects the curfew exception allowance in the rules file. */
  season: 2026 | 2027 | 2028;
}

export interface Team {
  id: string;
  name: string;
  /** Curfew exceptions already used this season, per Restricted Period (B9.5.3). */
  curfewExceptionsUsed: { RP1: number; RP2: number; RP3: number };
  /** Team estimate: minutes to build up the spare chassis into a raceable car (transfer, fire-up, set-up). */
  spareChassisBuildMin: Minutes;
}

export interface Chassis {
  id: string;
  serial: string;
  role: 'race' | 'spare';
  carId: string | null;
}

export interface Car {
  id: string;
  number: number;
  chassisId: string;
  /** Mechanics assigned to this car; shared mechanics have carId null on Mechanic. */
  mechanicIds: string[];
}

export type PartLocation = 'installed' | 'garage' | 'truck' | 'in_transit' | 'factory';

export interface PartType {
  id: string;
  name: string;
  partNumber: string;
  area: 'floor' | 'front_wing' | 'rear_wing' | 'suspension' | 'gearbox' | 'power_unit' | 'electronics' | 'brakes' | 'bodywork';
}

/** One physical part (an Assets object). Spares are parts with no car installed. */
export interface PartAsset {
  id: string;
  partTypeId: string;
  serial: string;
  location: PartLocation;
  installedOnCarId: string | null;
  /** Earliest time a non-installed part can be at the car (now for garage, later for truck, transit, factory). */
  availableAt: IsoTime;
  /** When set, this spare is reserved as cover for one car but may be borrowed by the other. */
  coverForCarId: string | null;
}

export interface Mechanic {
  id: string;
  name: string;
  skills: Skill[];
  carId: string | null;
}

/** Parc fermé status of a job, linked to Appendix B2 item ids in the rules file. */
export type ParcFermeClass =
  | { kind: 'permitted'; b2ItemId: string }
  | { kind: 'needs_td_approval'; reason: string; b2ItemId?: string }
  | { kind: 'not_permitted' };

export interface JobTemplate {
  key: string;
  name: string;
  durationMin: Minutes;
  skill: Skill;
  crew: 1 | 2;
  sparePartTypeId: string | null;
  /** Jobs that must finish first: "jobKey" (same fault) or "faultTypeId/jobKey" (another open fault on the
   *  same car; ignored when the car has no such open fault). */
  predecessors: string[];
  parcFerme: ParcFermeClass;
}

export interface FaultType {
  id: string;
  name: string;
  partTypeId: string;
  jobs: JobTemplate[];
  /** Words that identify this fault type in a free-text request (matched whole-word, case-insensitive). */
  keywords?: string[];
}

export type Severity = 'critical' | 'major' | 'minor';

export type FaultStatus = 'open' | 'planned' | 'in_progress' | 'resolved';

export interface Fault {
  id: string;
  /** JSM request key once synced, e.g. FERMA-12. */
  issueKey: string | null;
  carId: string;
  partAssetId: string;
  faultTypeId: string;
  severity: Severity;
  summary: string;
  loggedAt: IsoTime;
  status: FaultStatus;
  /** Accident-damage cause, for Appendix B2 §7 checks under parc fermé. */
  cause: 'barrier_contact' | 'car_contact' | 'off_track' | 'track_hazard' | 'wear' | 'failure';
}

/** One resolved job from earlier events, used to learn durations. */
export interface HistoricalJob {
  faultTypeId: string;
  jobKey: string;
  eventId: string;
  carId: string;
  actualMin: Minutes;
  resolvedAt: IsoTime;
}

export interface DemoWeekend {
  generatorVersion: string;
  seed: number;
  now: IsoTime;
  team: Team;
  event: RaceEvent;
  cars: Car[];
  chassis: Chassis[];
  mechanics: Mechanic[];
  partTypes: PartType[];
  parts: PartAsset[];
  faultTypes: FaultType[];
  faults: Fault[];
  history: HistoricalJob[];
  /** What the day-3 scheduler must reproduce for the demo story; checked by its tests. */
  expectedDemoOutcome: {
    carId: string;
    nextSession: SessionId;
    headroomOnCurrentPlanMin: Minutes;
    headroomIfBorrowingSpareFloorMin: Minutes;
    spareChassisConsequence: string;
  };
}
