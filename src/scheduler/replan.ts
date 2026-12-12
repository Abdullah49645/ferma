import type { IsoTime } from '../domain/types';
import type { LockedJob, Plan } from './types';

/** What a stored plan needs to be rebuilt: when it was made, and the jobs that had started by then. */
export interface PlanState {
  plannedAt: IsoTime;
  locked: Record<string, LockedJob>;
}

/**
 * Re-planning at `at`: jobs of the previous plan that started before `at` keep their slot (they are under
 * way or done); everything else is planned again from `at`. Jobs whose fault is gone simply drop out.
 */
export function replanState(previous: Plan, at: IsoTime): PlanState {
  const locked: Record<string, LockedJob> = {};
  for (const j of previous.jobs) {
    if (j.start < at) locked[j.id] = { start: j.start, end: j.end, mechanicIds: j.mechanicIds, partId: j.spare?.partId ?? null };
  }
  return { plannedAt: at, locked };
}
