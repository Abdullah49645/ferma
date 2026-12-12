import type { FaultType, Mechanic, PartType } from '../domain/types';

/**
 * Master data for the fictional demo team, Meridian Racing (cars 2 and 23).
 * No real team, driver, sponsor or livery names.
 * Durations are template estimates in minutes; history and the demo story are built on top of them.
 */

export const TEAM_NAME = 'Meridian Racing';

export const PART_TYPES: PartType[] = [
  { id: 'pt-floor', name: 'Floor assembly', partNumber: 'MR26-FL-100', area: 'floor' },
  { id: 'pt-rear-susp-kit', name: 'Rear-left suspension kit (wishbones, pushrod, upright)', partNumber: 'MR26-RS-210', area: 'suspension' },
  { id: 'pt-front-wing', name: 'Front wing assembly', partNumber: 'MR26-FW-300', area: 'front_wing' },
  { id: 'pt-rear-wing', name: 'Rear wing assembly', partNumber: 'MR26-RW-310', area: 'rear_wing' },
  { id: 'pt-gearbox', name: 'Gearbox casing and internals', partNumber: 'MR26-GB-400', area: 'gearbox' },
  { id: 'pt-brake-duct', name: 'Brake cooling duct', partNumber: 'MR26-BR-510', area: 'brakes' },
  { id: 'pt-sensor-lens', name: 'Ride-height sensor lens', partNumber: 'MR26-EL-620', area: 'electronics' },
  { id: 'pt-loom', name: 'Rear wiring loom', partNumber: 'MR26-EL-630', area: 'electronics' },
  { id: 'pt-hyd-line', name: 'Hydraulic line, rear', partNumber: 'MR26-HY-710', area: 'power_unit' },
  { id: 'pt-sidepod', name: 'Sidepod bodywork', partNumber: 'MR26-BW-800', area: 'bodywork' },
];

export const MECHANICS: Mechanic[] = [
  // Car 2 crew
  { id: 'm-01', name: 'Ana Ferreira', skills: ['general', 'suspension'], carId: 'car-2' },
  { id: 'm-02', name: 'Tom Okafor', skills: ['general', 'suspension'], carId: 'car-2' },
  { id: 'm-03', name: 'Leo Brandt', skills: ['powertrain', 'hydraulics'], carId: 'car-2' },
  { id: 'm-04', name: 'Priya Nair', skills: ['electronics', 'general'], carId: 'car-2' },
  { id: 'm-05', name: 'Sam Whitlock', skills: ['composites', 'general'], carId: 'car-2' },
  { id: 'm-06', name: 'Marta Kowal', skills: ['powertrain', 'general'], carId: 'car-2' },
  // Car 23 crew
  { id: 'm-07', name: 'Diego Salas', skills: ['general', 'suspension'], carId: 'car-23' },
  { id: 'm-08', name: 'Hannah Moore', skills: ['general', 'suspension'], carId: 'car-23' },
  { id: 'm-09', name: 'Yusuf Demir', skills: ['powertrain', 'hydraulics'], carId: 'car-23' },
  { id: 'm-10', name: 'Chloe Martin', skills: ['electronics', 'general'], carId: 'car-23' },
  { id: 'm-11', name: 'Ben Achebe', skills: ['composites', 'general'], carId: 'car-23' },
  { id: 'm-12', name: 'Ines Duarte', skills: ['powertrain', 'general'], carId: 'car-23' },
  // Shared
  { id: 'm-13', name: 'Kenji Mori', skills: ['composites'], carId: null },
  { id: 'm-14', name: 'Rosa Lindqvist', skills: ['composites', 'general'], carId: null },
];

const permitted = (b2ItemId: string) => ({ kind: 'permitted' as const, b2ItemId });
const accident = { kind: 'needs_td_approval' as const, reason: 'Accident-damage repair or replacement (Appendix B2 §7)', b2ItemId: 'B2-7' };
const notInB2 = { kind: 'not_permitted' as const };

export const FAULT_TYPES: FaultType[] = [
  {
    id: 'ft-floor',
    keywords: ['floor', 'plank', 'skid block'],
    name: 'Floor damage',
    partTypeId: 'pt-floor',
    jobs: [
      { key: 'strip', name: 'Remove rear bodywork and engine cover', durationMin: 20, skill: 'general', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-2.2') },
      { key: 'floor-off', name: 'Remove floor', durationMin: 24, skill: 'composites', crew: 2, sparePartTypeId: null, predecessors: ['strip'], parcFerme: permitted('B2-2.2') },
      { key: 'floor-fit', name: 'Fit replacement floor', durationMin: 35, skill: 'composites', crew: 2, sparePartTypeId: 'pt-floor', predecessors: ['floor-off', 'ft-rear-susp/susp-replace'], parcFerme: accident },
    ],
  },
  {
    id: 'ft-rear-susp',
    keywords: ['suspension', 'wishbone', 'wishbones', 'upright', 'pushrod', 'pullrod'],
    name: 'Rear suspension damage',
    partTypeId: 'pt-rear-susp-kit',
    jobs: [
      { key: 'susp-replace', name: 'Replace rear-left wishbones, pushrod and upright', durationMin: 45, skill: 'suspension', crew: 2, sparePartTypeId: 'pt-rear-susp-kit', predecessors: ['ft-floor/floor-off'], parcFerme: accident },
      { key: 'alignment', name: 'Set-up and alignment check', durationMin: 30, skill: 'suspension', crew: 1, sparePartTypeId: null, predecessors: ['susp-replace', 'ft-floor/floor-fit'], parcFerme: accident },
      { key: 'fire-up', name: 'Fire-up and systems check', durationMin: 15, skill: 'powertrain', crew: 1, sparePartTypeId: null, predecessors: ['alignment'], parcFerme: permitted('B2-8.1') },
    ],
  },
  {
    id: 'ft-front-wing',
    keywords: ['front wing', 'endplate', 'nose'],
    name: 'Front wing damage',
    partTypeId: 'pt-front-wing',
    jobs: [
      { key: 'fw-replace', name: 'Replace front wing assembly', durationMin: 15, skill: 'general', crew: 1, sparePartTypeId: 'pt-front-wing', predecessors: [], parcFerme: accident },
    ],
  },
  {
    id: 'ft-gbx-check',
    keywords: ['gearbox', 'transmission', 'gear selection'],
    name: 'Gearbox check after impact',
    partTypeId: 'pt-gearbox',
    jobs: [
      { key: 'borescope', name: 'Gearbox borescope inspection', durationMin: 40, skill: 'powertrain', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-8.4') },
    ],
  },
  {
    id: 'ft-rear-wing',
    keywords: ['rear wing', 'drs', 'beam wing'],
    name: 'Rear wing damage',
    partTypeId: 'pt-rear-wing',
    jobs: [
      { key: 'rw-replace', name: 'Replace rear wing assembly', durationMin: 25, skill: 'general', crew: 2, sparePartTypeId: 'pt-rear-wing', predecessors: [], parcFerme: accident },
    ],
  },
  {
    id: 'ft-brake-duct',
    keywords: ['brake duct', 'brake cooling', 'duct'],
    name: 'Brake duct blockage or damage',
    partTypeId: 'pt-brake-duct',
    jobs: [
      { key: 'duct-clean', name: 'Clear and inspect brake duct', durationMin: 15, skill: 'general', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-2.5') },
    ],
  },
  {
    id: 'ft-sensor-lens',
    keywords: ['sensor', 'lens', 'ride-height'],
    name: 'Sensor lens damaged',
    partTypeId: 'pt-sensor-lens',
    jobs: [
      { key: 'lens-swap', name: 'Replace ride-height sensor lens', durationMin: 10, skill: 'electronics', crew: 1, sparePartTypeId: 'pt-sensor-lens', predecessors: [], parcFerme: permitted('B2-5.7') },
    ],
  },
  {
    id: 'ft-loom',
    keywords: ['loom', 'wiring', 'connector', 'harness'],
    name: 'Wiring loom fault',
    partTypeId: 'pt-loom',
    jobs: [
      { key: 'loom-repair', name: 'Repair loom (connector pin, heatshrink)', durationMin: 35, skill: 'electronics', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-5.6') },
    ],
  },
  {
    id: 'ft-hyd-leak',
    keywords: ['hydraulic', 'leak', 'hydraulics'],
    name: 'Hydraulic leak',
    partTypeId: 'pt-hyd-line',
    jobs: [
      { key: 'leak-trace', name: 'Leak detection and trace', durationMin: 20, skill: 'hydraulics', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-6.7') },
      { key: 'line-replace', name: 'Replace hydraulic line', durationMin: 40, skill: 'hydraulics', crew: 1, sparePartTypeId: 'pt-hyd-line', predecessors: ['leak-trace'], parcFerme: notInB2 },
      { key: 'bleed', name: 'Bleed and pressure-test system', durationMin: 20, skill: 'hydraulics', crew: 1, sparePartTypeId: null, predecessors: ['line-replace'], parcFerme: permitted('B2-6.4') },
    ],
  },
  {
    id: 'ft-sidepod',
    keywords: ['sidepod', 'bodywork panel'],
    name: 'Sidepod bodywork damage',
    partTypeId: 'pt-sidepod',
    jobs: [
      { key: 'sidepod-patch', name: 'Patch and bond sidepod bodywork', durationMin: 30, skill: 'composites', crew: 1, sparePartTypeId: null, predecessors: [], parcFerme: permitted('B2-2.7') },
    ],
  },
];
