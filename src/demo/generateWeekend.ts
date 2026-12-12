import type {
  Car,
  Chassis,
  DemoWeekend,
  Fault,
  FaultType,
  HistoricalJob,
  IsoTime,
  PartAsset,
  RaceEvent,
  Severity,
} from '../domain/types';
import { FAULT_TYPES, MECHANICS, PART_TYPES, TEAM_NAME } from './meridian';
import { createRng, type Rng } from './rng';

export const GENERATOR_VERSION = '1.0.0';
export const DEFAULT_SEED = 2326;

const MIN = 60_000;
const at = (base: IsoTime, offsetMin: number): IsoTime => new Date(Date.parse(base) + offsetMin * MIN).toISOString();

/**
 * Fixed demo timetable (standard format) at a fictional circuit, in UTC.
 * Track local time is Europe/Madrid (UTC+2 in July): FP1 Fri 13:30, FP2 17:00, FP3 Sat 12:30, Q 16:00, Race Sun 15:00.
 * Qualifying starts 2.5 h after FP3 ends, inside the 2 to 3 h window of B2.4.1.
 * The app runs a demo clock that starts at `now` when "Load demo weekend" is clicked.
 */
const FP3_START = '2026-07-11T10:30:00.000Z';
const DEMO_NOW = at(FP3_START, 35); // FP3 is running; car 23 hit the wall 10 minutes ago

function buildEvent(): RaceEvent {
  const fp1 = at(FP3_START, -23 * 60);
  const fp2 = at(fp1, 210);
  const q = at(FP3_START, 210);
  const race = at(q, 23 * 60);
  return {
    id: 'ev-valmont-2026',
    name: 'Valmont Grand Prix',
    circuit: 'Circuit de Valmont',
    trackTimeZone: 'Europe/Madrid',
    homeTimeZone: 'Europe/London',
    format: 'standard',
    season: 2026,
    sessions: [
      { id: 'FP1', start: fp1, end: at(fp1, 60) },
      { id: 'FP2', start: fp2, end: at(fp2, 60) },
      { id: 'FP3', start: FP3_START, end: at(FP3_START, 60) },
      { id: 'Q', start: q, end: at(q, 60) },
      { id: 'Race', start: race, end: at(race, 120) },
    ],
  };
}

function buildCarsAndChassis(): { cars: Car[]; chassis: Chassis[] } {
  const mechanicsFor = (carId: string) => MECHANICS.filter((m) => m.carId === carId).map((m) => m.id);
  return {
    cars: [
      { id: 'car-2', number: 2, chassisId: 'ch-01', mechanicIds: mechanicsFor('car-2') },
      { id: 'car-23', number: 23, chassisId: 'ch-02', mechanicIds: mechanicsFor('car-23') },
    ],
    chassis: [
      { id: 'ch-01', serial: 'MR26-01', role: 'race', carId: 'car-2' },
      { id: 'ch-02', serial: 'MR26-02', role: 'race', carId: 'car-23' },
      { id: 'ch-03', serial: 'MR26-03', role: 'spare', carId: null },
    ],
  };
}

/** Installed parts for both cars plus the spares pool. Spare availability drives the demo story. */
function buildParts(now: IsoTime): PartAsset[] {
  const parts: PartAsset[] = [];
  let n = 0;
  const add = (p: Omit<PartAsset, 'id' | 'serial'>) => {
    n += 1;
    const pt = PART_TYPES.find((t) => t.id === p.partTypeId)!;
    parts.push({ id: `pa-${String(n).padStart(3, '0')}`, serial: `${pt.partNumber}-${String(n).padStart(3, '0')}`, ...p });
  };
  for (const carId of ['car-2', 'car-23']) {
    for (const pt of PART_TYPES) {
      add({ partTypeId: pt.id, location: 'installed', installedOnCarId: carId, availableAt: now, coverForCarId: null });
    }
  }
  const spare = (partTypeId: string, location: PartAsset['location'], etaMin: number, coverForCarId: string | null = null) =>
    add({ partTypeId, location, installedOnCarId: null, availableAt: at(now, etaMin), coverForCarId });

  // The two floors: car 2's cover floor is in the garage, car 23's is still on its way from the airport.
  spare('pt-floor', 'garage', 0, 'car-2');
  spare('pt-floor', 'in_transit', 113, 'car-23');
  spare('pt-floor', 'factory', 26 * 60);
  spare('pt-rear-susp-kit', 'garage', 0);
  spare('pt-rear-susp-kit', 'truck', 30);
  spare('pt-front-wing', 'garage', 0);
  spare('pt-front-wing', 'garage', 0);
  spare('pt-front-wing', 'truck', 20);
  spare('pt-rear-wing', 'garage', 0);
  spare('pt-gearbox', 'truck', 45);
  spare('pt-sensor-lens', 'garage', 0);
  spare('pt-sensor-lens', 'garage', 0);
  spare('pt-hyd-line', 'garage', 0);
  spare('pt-brake-duct', 'garage', 0);
  return parts;
}

const installedPart = (parts: PartAsset[], carId: string, partTypeId: string) =>
  parts.find((p) => p.installedOnCarId === carId && p.partTypeId === partTypeId)!;

/** Durations from 8 earlier events, scattered around the template estimate. */
function buildHistory(rng: Rng, event: RaceEvent): HistoricalJob[] {
  const history: HistoricalJob[] = [];
  const pastEvents = Array.from({ length: 8 }, (_, i) => ({ id: `ev-past-${i + 1}`, end: at(event.sessions[0].start, -(8 - i) * 14 * 24 * 60) }));
  for (const ev of pastEvents) {
    for (const ft of FAULT_TYPES) {
      const occurrences = rng.int(0, 3);
      for (let k = 0; k < occurrences; k++) {
        for (const job of ft.jobs) {
          // Experienced crews beat most templates slightly; spread about 15%.
          const factor = 0.9 + 0.15 * rng.normal();
          history.push({
            faultTypeId: ft.id,
            jobKey: job.key,
            eventId: ev.id,
            carId: rng.pick(['car-2', 'car-23']),
            actualMin: Math.max(5, Math.round(job.durationMin * factor)),
            resolvedAt: at(ev.end, -rng.int(60, 3 * 24 * 60)),
          });
        }
      }
    }
  }
  return history;
}

const ROUTINE: { ft: string; severity: Severity; cause: Fault['cause']; summary: string }[] = [
  { ft: 'ft-brake-duct', severity: 'minor', cause: 'wear', summary: 'Rubber build-up in front-left brake duct' },
  { ft: 'ft-sensor-lens', severity: 'minor', cause: 'off_track', summary: 'Ride-height sensor lens cracked by debris' },
  { ft: 'ft-loom', severity: 'major', cause: 'failure', summary: 'Intermittent signal on rear loom connector' },
  { ft: 'ft-sidepod', severity: 'minor', cause: 'off_track', summary: 'Sidepod lower edge chipped on kerb' },
  { ft: 'ft-hyd-leak', severity: 'major', cause: 'failure', summary: 'Weep from rear hydraulic line union' },
  { ft: 'ft-front-wing', severity: 'minor', cause: 'off_track', summary: 'Front wing endplate scuffed on kerb' },
];

/** Friday's faults, all resolved: makes the weekend feel lived-in and seeds this event's own history. */
function buildFridayFaults(rng: Rng, event: RaceEvent, parts: PartAsset[]): Fault[] {
  const faults: Fault[] = [];
  const fp1 = event.sessions.find((s) => s.id === 'FP1')!;
  for (let i = 0; i < 18; i++) {
    const r = rng.pick(ROUTINE);
    const carId = rng.pick(['car-2', 'car-23']);
    const ft = FAULT_TYPES.find((f) => f.id === r.ft)!;
    faults.push({
      id: `f-fri-${String(i + 1).padStart(2, '0')}`,
      issueKey: null,
      carId,
      partAssetId: installedPart(parts, carId, ft.partTypeId).id,
      faultTypeId: ft.id,
      severity: r.severity,
      summary: r.summary,
      loggedAt: at(fp1.start, rng.int(0, 7 * 60)),
      status: 'resolved',
      cause: r.cause,
    });
  }
  return faults.sort((a, b) => a.loggedAt.localeCompare(b.loggedAt));
}

/** The live FP3 scenario: car 23 hits the barrier at 10:55Z; faults arrive in JSM a few minutes apart. */
function buildCrashFaults(parts: PartAsset[], now: IsoTime): Fault[] {
  const crash = (id: string, ft: FaultType['id'], minutesAgo: number, severity: Severity, summary: string): Fault => {
    const type = FAULT_TYPES.find((f) => f.id === ft)!;
    return {
      id,
      issueKey: null,
      carId: 'car-23',
      partAssetId: installedPart(parts, 'car-23', type.partTypeId).id,
      faultTypeId: ft,
      severity,
      summary,
      loggedAt: at(now, -minutesAgo),
      status: 'open',
      cause: 'barrier_contact',
    };
  };
  return [
    crash('f-sat-01', 'ft-rear-susp', 6, 'critical', 'Rear-left wishbones and upright bent after barrier contact, Turn 9'),
    crash('f-sat-02', 'ft-floor', 5, 'critical', 'Rear floor edge and plank cracked, Turn 9 impact'),
    crash('f-sat-03', 'ft-front-wing', 4, 'major', 'Front wing left endplate torn off'),
    crash('f-sat-04', 'ft-gbx-check', 2, 'major', 'Gearbox check required after 14 g rear impact'),
  ];
}

function buildCar2OpenFaults(parts: PartAsset[], now: IsoTime): Fault[] {
  return [
    {
      id: 'f-sat-05',
      issueKey: null,
      carId: 'car-2',
      partAssetId: installedPart(parts, 'car-2', 'pt-brake-duct').id,
      faultTypeId: 'ft-brake-duct',
      severity: 'minor',
      summary: 'Debris in rear-right brake duct after FP3 run',
      loggedAt: at(now, -12),
      status: 'open',
      cause: 'wear',
    },
  ];
}

export function generateDemoWeekend(seed: number = DEFAULT_SEED): DemoWeekend {
  const rng = createRng(seed);
  const now = DEMO_NOW;
  const event = buildEvent();
  const { cars, chassis } = buildCarsAndChassis();
  const parts = buildParts(now);
  const faults = [...buildFridayFaults(rng, event, parts), ...buildCrashFaults(parts, now), ...buildCar2OpenFaults(parts, now)];
  return {
    generatorVersion: GENERATOR_VERSION,
    seed,
    now,
    team: { id: 'team-meridian', name: TEAM_NAME, curfewExceptionsUsed: { RP1: 2, RP2: 1, RP3: 2 }, spareChassisBuildMin: 360 },
    event,
    cars,
    chassis,
    mechanics: MECHANICS,
    partTypes: PART_TYPES,
    parts,
    faultTypes: FAULT_TYPES,
    faults,
    history: buildHistory(rng, event),
    expectedDemoOutcome: {
      carId: 'car-23',
      nextSession: 'Q',
      headroomOnCurrentPlanMin: -18,
      headroomIfBorrowingSpareFloorMin: 6,
      spareChassisConsequence:
        'Chassis change after FP3 started: the car may not run until the Pit Lane opens before the Race (B3.1.3a), so it misses Qualifying.',
    },
  };
}
