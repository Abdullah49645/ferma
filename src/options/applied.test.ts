import { describe, expect, it } from 'vitest';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { schedule } from '../scheduler/schedule';
import { appliedComment, mergeChoices, optionsFor, type Choices } from './applied';

const w = generateDemoWeekend();
const borrow = optionsFor(w, {}, 'car-23').find((o) => o.kind === 'borrow_spare')!;
const chosen: Choices = {
  'car-23': {
    carId: 'car-23',
    optionId: borrow.id,
    kind: borrow.kind,
    title: borrow.title,
    scheduleOptions: borrow.scheduleOptions,
    chosenBy: { accountId: 'acc-1', displayName: 'Race engineer' },
    chosenAtDemo: w.now,
    chosenAtReal: '2026-12-14T10:00:00.000Z',
  },
};

describe('applied plans', () => {
  it('runs the team plan with the applied option', () => {
    const plan = schedule(w, mergeChoices(chosen));
    expect(plan.cars.find((c) => c.carId === 'car-23')!.headroomMin).toBe(6);
  });

  it('still compares every option for the car, marking the one in force', () => {
    const opts = optionsFor(w, chosen, 'car-23');
    expect(opts.find((o) => o.applied)!.id).toBe(borrow.id);
    expect(opts.find((o) => o.kind === 'current')).toMatchObject({ applied: false, headroomMin: -18 });
  });

  it('keeps the other car\'s choice in force when listing options for this car', () => {
    // With car 23 holding car 2's cover floor, car 2's plan is unchanged (it needs no floor) and current is in force.
    const opts = optionsFor(w, chosen, 'car-2');
    expect(opts[0]).toMatchObject({ kind: 'current', applied: true });
  });

  it('writes a plain comment with headroom, costs, side effects and who chose it', () => {
    const text = appliedComment(borrow, 23, 'Race engineer', w.now, w.event.trackTimeZone);
    expect(text).toContain("Ferma plan applied for car 23: Borrow car 2's spare floor assembly.");
    expect(text).toContain('Ready 15:54, +6 min to Q start (16:00).');
    expect(text).toMatch(/Side effect: Car 2 has no spare floor assembly until 14:58/);
    expect(text).toContain('Chosen by Race engineer at 13:05 track time.');
  });
});
