// How much of a person's capacity in a period one task takes (the sprint Capacidade, Equipes and
// report_sprint_capacity). Decided after the owner's report of 2026-12-03, where delivered
// history on a sprint board made 80 h of capacity carry 679 h:
//
// - Time the person already worked on the task inside the period counts as it is, whatever the
//   task's state: it used those hours.
// - While the task is open, what is left of its estimate counts too: the estimate minus all the
//   time this person worked on it (never below zero). Each assignee carries the whole remainder,
//   as each carried the whole estimate before (time counts per assignee).
// - Delivered or aborted tasks leave nothing to do, so only their time in the period counts.
//   History delivered before the period, imported or not, therefore takes nothing.
// - Ongoing tasks (no estimate) have no remainder: only their time in the period counts.
// - Overdue tasks are still open work, so their remainder counts like any other.
// - A task on another sprint board whose dates overlap the period counts its remainder by the
//   share of that sprint's working time that falls in the period (`periodShare`).
// - While a sprint runs, its period is the days ahead: today (the company's day) to its last day
//   (`countingWindow`; owner, 2026-12-10: "we don't count what has passed as livre"). Capacity,
//   time worked and the shares then all count those days only, and another sprint's remainder is
//   spread over its own days ahead (`daysFrom`). Before a sprint starts and after it ends, its
//   period is all of its days.

/** Minutes one task takes from one person in a period, before any share of another sprint. */
export function taskLoadMinutes(input: SprintTaskInput): number {
  return sprintTaskLoad(input).allocatedMinutes;
}

type SprintTaskInput = {
  estimateMinutes: number | null;
  isOpen: boolean;
  /** Everything the person worked on the task, at any time. */
  workedMinutes: number;
  /** What the person worked on the task on days of the period. */
  workedInPeriodMinutes: number;
  /** The part of the remainder that belongs to the period: 1 for the period's own board. */
  share?: number;
};

/**
 * One task's hours for one person, split into what is already worked and what is still to do
 * (owner, 2026-12-03: "the consumed and remaining need to be very clear"). The task's own numbers
 * come first; the `allocated…` parts are what the period counts, so they always add up to
 * `allocatedMinutes` and the dialog's two-part bar has the same length as before.
 */
export type TaskLoadSplit = {
  /** The person's time on the task at any time, in whole minutes. */
  workedMinutes: number;
  /** What is left of the estimate: never below zero, 0 when delivered, null without estimate. */
  remainingMinutes: number | null;
  /** The person worked longer than the estimate. */
  isOverEstimate: boolean;
  /** Minutes the task takes from the period. */
  allocatedMinutes: number;
  /** The part of `allocatedMinutes` that is time already worked. */
  allocatedWorkedMinutes: number;
  /** The part of `allocatedMinutes` that is work still to do. */
  allocatedRemainingMinutes: number;
};

/**
 * A task in a sprint's period, by the rule at the top of this file: the worked part is the time
 * worked in the period (time from before it is in `workedMinutes`, not in the period), the part
 * to do is what is left of the estimate, by the share of another sprint.
 */
export function sprintTaskLoad(input: SprintTaskInput): TaskLoadSplit {
  const allocatedWorkedMinutes = Math.max(0, input.workedInPeriodMinutes);
  const allocatedRemainingMinutes = Math.round(remainingMinutes(input) * (input.share ?? 1));
  return {
    ...taskTotals(input),
    allocatedMinutes: allocatedWorkedMinutes + allocatedRemainingMinutes,
    allocatedWorkedMinutes,
    allocatedRemainingMinutes,
  };
}

/**
 * An open task in a person's week (Equipes when no sprint runs for them). The week has no dates
 * of its own to count worked time in, so it keeps its rule: the task takes its whole estimate.
 * Inside that estimate, the time already worked is the done part and the rest is still to do;
 * time worked past the estimate is flagged but does not grow the week's total.
 */
export function weekTaskLoad(input: { estimateMinutes: number; workedMinutes: number }) {
  const totals = taskTotals({ ...input, isOpen: true });
  const allocatedWorkedMinutes = Math.min(totals.workedMinutes, input.estimateMinutes);
  return {
    ...totals,
    allocatedMinutes: input.estimateMinutes,
    allocatedWorkedMinutes,
    allocatedRemainingMinutes: input.estimateMinutes - allocatedWorkedMinutes,
  } satisfies TaskLoadSplit;
}

/** The task's own worked and remaining time for one person, whatever the period. */
function taskTotals(input: {
  estimateMinutes: number | null;
  isOpen: boolean;
  workedMinutes: number;
}) {
  const workedMinutes = Math.round(Math.max(0, input.workedMinutes));
  if (input.estimateMinutes === null)
    return { workedMinutes, remainingMinutes: null, isOverEstimate: false };
  return {
    workedMinutes,
    remainingMinutes: Math.round(remainingMinutes(input)),
    isOverEstimate: input.workedMinutes > input.estimateMinutes,
  };
}

/** What is left of the estimate of an open task for one person; 0 when delivered or ongoing. */
export function remainingMinutes(input: {
  estimateMinutes: number | null;
  isOpen: boolean;
  workedMinutes: number;
}): number {
  if (!input.isOpen || input.estimateMinutes === null) return 0;
  return Math.max(0, input.estimateMinutes - Math.max(0, input.workedMinutes));
}

export type CivilPeriod = { startsOn: string; endsOn: string };

/** The days of `period` from `day` on, or null when it is over by then. */
export function daysFrom(period: CivilPeriod, day: string): CivilPeriod | null {
  const startsOn = period.startsOn > day ? period.startsOn : day;
  return startsOn <= period.endsOn ? { startsOn, endsOn: period.endsOn } : null;
}

/**
 * The days a sprint's Capacidade counts on `today`: from today to its last day while it runs, so
 * what has passed is never free time; all of its days before it starts and after it ends.
 * `countsFrom` is today while it runs, else null.
 */
export function countingWindow(
  sprint: CivilPeriod,
  today: string,
): CivilPeriod & { countsFrom: string | null } {
  const isRunning = sprint.startsOn < today && today <= sprint.endsOn;
  return isRunning
    ? { startsOn: today, endsOn: sprint.endsOn, countsFrom: today }
    : { ...sprint, countsFrom: null };
}

/** The days two inclusive periods share, or null when they do not meet. */
export function overlapOf(first: CivilPeriod, second: CivilPeriod): CivilPeriod | null {
  const startsOn = first.startsOn > second.startsOn ? first.startsOn : second.startsOn;
  const endsOn = first.endsOn < second.endsOn ? first.endsOn : second.endsOn;
  return startsOn <= endsOn ? { startsOn, endsOn } : null;
}

/**
 * The part of `other`'s work that falls in `period`: the person's working minutes in the days both
 * share over their working minutes in all of `other`. When the person has no working time in
 * `other` at all (time off throughout), calendar days decide instead, so the work is not lost.
 */
export function periodShare(
  other: CivilPeriod,
  period: CivilPeriod,
  workingMinutes: (days: CivilPeriod) => number,
): number {
  const overlap = overlapOf(other, period);
  if (!overlap) return 0;
  const otherMinutes = workingMinutes(other);
  if (otherMinutes > 0) return workingMinutes(overlap) / otherMinutes;
  return dayCount(overlap) / dayCount(other);
}

function dayCount(days: CivilPeriod): number {
  const start = Date.parse(`${days.startsOn}T00:00:00Z`);
  const end = Date.parse(`${days.endsOn}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}
