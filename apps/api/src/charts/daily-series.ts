// The day-by-day numbers behind burndown, burnup, scope churn and cumulative flow (spec §16): what
// the board held at the end of each day of the sprint, replayed from its tasks' changes.
//
// - Scope is every task on the board that day; done is those in a done column (spec §16: "Done"
//   is a done stage); remaining is the rest. Each in tasks and in estimated minutes.
// - Churn compares each day's end with the day before: a task that arrived is added, one that
//   left (another board, deleted) is removed, an estimate raised or lowered adds or removes the
//   difference. So the scope always moves by exactly added minus removed. The first day has no
//   churn: what is on the board then is the work committed to the sprint.
// - Only the sprint's days are drawn, and only the tasks that were open on the board at some
//   point of them: one already delivered before the first day is not this sprint's work.
// - The ideal line starts at the first day's remaining work and falls evenly to zero on the end
//   day; days after the end day stay at zero. When the sprint's dates start before any task was
//   on the board, it starts on the first day with work instead (from nothing it would stay flat
//   at zero), and has no value on the days before.
import type { ChartDayActualResponse, ChartDayResponse, WorkAmount } from '@rr/shared';
import { addDays, daysBetween, everyDay, laterDay } from './calendar-days.js';
import {
  isDoneStage,
  UNRECORDED_STAGE,
  type ChartStage,
  type TaskHistory,
} from './task-changes.js';
import { replayTasks, type TaskState } from './task-replay.js';

/** At most this many days are drawn; a longer period shows its last ones (a year and a day). */
export const MAX_SHOWN_DAYS = 366;

export type DailySeriesInput = {
  stages: ChartStage[];
  tasks: TaskHistory[];
  timeZone: string;
  startDay: string;
  endDay: string;
  today: string;
  /** The first day any task was on the board: the ideal line starts no earlier. */
  firstActivityDay: string | null;
};

export type DailySeries = {
  days: ChartDayResponse[];
  isTrimmed: boolean;
  /** Tasks on the board on any shown day up to today, and how many of them had no estimate. */
  taskCount: number;
  tasksWithoutEstimate: number;
};

function noWork(): WorkAmount {
  return { tasks: 0, minutes: 0 };
}

function addTask(amount: WorkAmount, minutes: number): void {
  amount.tasks += 1;
  amount.minutes += minutes;
}

/** The days drawn: the sprint's, or its last `MAX_SHOWN_DAYS` when it is longer. */
function shownDays(input: DailySeriesInput): { days: string[]; isTrimmed: boolean } {
  const firstShown = laterDay(input.startDay, addDays(input.endDay, 1 - MAX_SHOWN_DAYS));
  return { days: everyDay(firstShown, input.endDay), isTrimmed: firstShown > input.startDay };
}

/** The tasks of the sprint: those not already in a done column when its first day began. */
function sprintTasks(input: DailySeriesInput, stageOf: Map<string, ChartStage>): TaskHistory[] {
  const before = replayTasks(input.tasks, input.timeZone).stateAtEndOf(addDays(input.startDay, -1));
  return input.tasks.filter((_, index) => {
    const stageId = before[index]!.stageId;
    return stageId === null || !isDoneStage(stageOf.get(stageId));
  });
}

/** Scope, done, remaining and the amount in each column, for one day's states. */
function boardAt(states: TaskState[], stages: ChartStage[]) {
  const stageIndex = new Map(stages.map((stage, index) => [stage.id, index]));
  stageIndex.set(UNRECORDED_STAGE, stages.length);
  const byStage = [...stages, null].map(noWork);
  const scope = noWork();
  const done = noWork();

  for (const state of states) {
    if (state.stageId === null) continue;
    const minutes = state.estimateMinutes ?? 0;
    addTask(scope, minutes);
    const index = stageIndex.get(state.stageId);
    if (index !== undefined) addTask(byStage[index]!, minutes);
    if (isDoneStage(stages[index ?? -1])) addTask(done, minutes);
  }

  const remaining = { tasks: scope.tasks - done.tasks, minutes: scope.minutes - done.minutes };
  return { scope, done, remaining, byStage };
}

/** What came onto the board and what left it between two days' ends (see the top of the file). */
function churnBetween(before: TaskState[], after: TaskState[]) {
  const added = noWork();
  const removed = noWork();
  after.forEach((now, index) => {
    const then = before[index]!;
    const wasOnBoard = then.stageId !== null;
    const isOnBoard = now.stageId !== null;
    if (!wasOnBoard && isOnBoard) addTask(added, now.estimateMinutes ?? 0);
    if (wasOnBoard && !isOnBoard) addTask(removed, then.estimateMinutes ?? 0);
    if (!wasOnBoard || !isOnBoard) return;
    const change = (now.estimateMinutes ?? 0) - (then.estimateMinutes ?? 0);
    if (change > 0) added.minutes += change;
    if (change < 0) removed.minutes -= change;
  });
  return { added, removed };
}

/** The ideal line's first day: the start day, or the first day with work when that is later. */
function idealStartDay(input: DailySeriesInput): string {
  return input.firstActivityDay ? laterDay(input.startDay, input.firstActivityDay) : input.startDay;
}

/** The work remaining at the end of the ideal line's first day: what it falls from. */
function committedWork(input: DailySeriesInput, firstDay: string): WorkAmount {
  const states = replayTasks(input.tasks, input.timeZone).stateAtEndOf(firstDay);
  return boardAt(states, input.stages).remaining;
}

/** The ideal line on `day`: `committed` falling evenly from `firstDay` to zero on the end day. */
function idealOn(day: string, firstDay: string, committed: WorkAmount, endDay: string) {
  if (day < firstDay) return null;
  const length = daysBetween(firstDay, endDay);
  const elapsed = daysBetween(firstDay, day);
  const share = length <= 0 ? (elapsed <= 0 ? 1 : 0) : Math.max(0, 1 - elapsed / length);
  return { tasks: committed.tasks * share, minutes: committed.minutes * share };
}

export function dailySeries(fullInput: DailySeriesInput): DailySeries {
  const stageOf = new Map(fullInput.stages.map((stage) => [stage.id, stage]));
  const input = { ...fullInput, tasks: sprintTasks(fullInput, stageOf) };
  const { days, isTrimmed } = shownDays(input);
  const idealFrom = idealStartDay(input);
  const committed = committedWork(input, idealFrom);
  const replay = replayTasks(input.tasks, input.timeZone);
  let previous = replay.stateAtEndOf(addDays(days[0]!, -1));

  const counted = new Set<number>();
  const lastEstimate = new Map<number, number | null>();
  const result: ChartDayResponse[] = [];

  for (const day of days) {
    const ideal = idealOn(day, idealFrom, committed, input.endDay);
    if (day > input.today) {
      result.push({ day, ideal, actual: null });
      continue;
    }
    const states = replay.stateAtEndOf(day);
    const churn =
      day === input.startDay
        ? { added: noWork(), removed: noWork() }
        : churnBetween(previous, states);
    const actual: ChartDayActualResponse = { ...boardAt(states, input.stages), ...churn };
    result.push({ day, ideal, actual });

    states.forEach((state, index) => {
      if (state.stageId === null) return;
      counted.add(index);
      lastEstimate.set(index, state.estimateMinutes);
    });
    previous = states;
  }

  const tasksWithoutEstimate = [...counted].filter(
    (index) => lastEstimate.get(index) === null,
  ).length;
  return { days: result, isTrimmed, taskCount: counted.size, tasksWithoutEstimate };
}
