import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { parseFaultRequest, type IncomingRequest } from './parseFault';

const w = generateDemoWeekend();
const req = (summary: string, description = ''): IncomingRequest => ({ issueKey: 'FRM-9', projectKey: 'FRM', summary, description, createdAt: w.now });
const parse = (summary: string, description?: string) => parseFaultRequest(req(summary, description), w, w.now);

describe('fault request parser', () => {
  it('reads the field lines Ferma writes', () => {
    const r = parse('Car 2: Hydraulic weep at rear line union', 'Spotted after FP3.\n\nCar: 2\nFault type: Hydraulic leak\nSeverity: major\nCause: failure');
    expect(r).toEqual({
      ok: true,
      fault: expect.objectContaining({ id: 'f-jsm-FRM-9', issueKey: 'FRM-9', carId: 'car-2', faultTypeId: 'ft-hyd-leak', severity: 'major', cause: 'failure', summary: 'Hydraulic weep at rear line union', status: 'open' }),
    });
  });

  it('reads car and fault type from free text', () => {
    const r = parse('Car 23 front wing endplate damaged on kerb');
    expect(r.ok && r.fault).toMatchObject({ carId: 'car-23', faultTypeId: 'ft-front-wing', severity: 'major' });
    const crash = parse('Car 23 hit the wall, rear wishbones bent');
    expect(crash.ok && crash.fault).toMatchObject({ faultTypeId: 'ft-rear-susp', severity: 'critical', cause: 'barrier_contact' });
  });

  it('prefers the more specific fault type on overlapping words', () => {
    // "brake duct" beats the bare "duct"; "rear wing" is its own type, not the floor.
    expect((parse('Car 2 brake duct blocked') as { fault: { faultTypeId: string } }).fault.faultTypeId).toBe('ft-brake-duct');
    expect((parse('Car 2 rear wing flap cracked') as { fault: { faultTypeId: string } }).fault.faultTypeId).toBe('ft-rear-wing');
  });

  it('does not guess a car or fault type it cannot find', () => {
    expect(parse('Car 7 floor damage')).toEqual({ ok: false, reason: expect.stringMatching(/No car of ours/) });
    expect(parse('Car 2 driver reports odd vibration')).toEqual({ ok: false, reason: expect.stringMatching(/No known fault type/) });
  });

  it('is deterministic', () => {
    expect(JSON.stringify(parse('Car 23 gearbox noise'))).toBe(JSON.stringify(parse('Car 23 gearbox noise')));
  });
});
