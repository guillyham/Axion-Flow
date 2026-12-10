// Regression (owner report 2026-12-10, docs/reports/2026-12-10-sprint-screens-load.md): the
// daily series now replays only each day's own changes instead of every task on every day, which
// made a long board's charts take seconds. Its answers must not change, so this keeps the series
// as it was computed before, written the plain way (every task's state copied at the end of every
// day and compared whole), and checks that both give the same days for any history.
import { localDate, type ChartDayResponse, type WorkAmount } from '@rr/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, everyDay, laterDay } from './calendar-days.js';
import { dailySeries, MAX_SHOWN_DAYS, type DailySeriesInput } from './daily-series.js';
import {
  isDoneStage,
  UNRECORDED_STAGE,
  type ChartStage,
  type TaskChange,
  type TaskHistory,
} from './task-changes.js';

type TaskState = { stageId: string | null; estimateMinutes: number | null };

/** The replay as it was: every task walked and every state copied on every day asked. */
function plainReplay(tasks: TaskHistory[], timeZone: string) {
  const datedChanges = tasks.map((task) =>
    task.changes.map((change) => ({ day: localDate(change.at, timeZone), change })),
  );
  const states: TaskState[] = tasks.map(() => ({ stageId: null, estimateMinutes: null }));
  const nextChange = tasks.map(() => 0);
  return (day: string): TaskState[] => {
    datedChanges.forEach((changes, taskIndex) => {
      const state = states[taskIndex]!;
      while (nextChange[taskIndex]! < changes.length) {
        const dated = changes[nextChange[taskIndex]!]!;
        if (dated.day > day) break;
        if (dated.change.kind === 'placed') state.stageId = dated.change.stageId;
        else state.estimateMinutes = dated.change.estimateMinutes;
        nextChange[taskIndex]! += 1;
      }
    });
    return states.map((state) => ({ ...state }));
  };
}

function noWork(): WorkAmount {
  return { tasks: 0, minutes: 0 };
}

function addTask(amount: WorkAmount, minutes: number) {
  amount.tasks += 1;
  amount.minutes += minutes;
}

function plainBoardAt(states: TaskState[], stages: ChartStage[]) {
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

function plainChurn(before: TaskState[], after: TaskState[]) {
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

/** daily-series.ts's `dailySeries` as it was before the change, step for step. */
function plainDailySeries(fullInput: DailySeriesInput) {
  const stageOf = new Map(fullInput.stages.map((stage) => [stage.id, stage]));
  const atStart = plainReplay(fullInput.tasks, fullInput.timeZone)(addDays(fullInput.startDay, -1));
  const input = {
    ...fullInput,
    tasks: fullInput.tasks.filter((_, index) => {
      const stageId = atStart[index]!.stageId;
      return stageId === null || !isDoneStage(stageOf.get(stageId));
    }),
  };
  const firstShown = laterDay(input.startDay, addDays(input.endDay, 1 - MAX_SHOWN_DAYS));
  const days = everyDay(firstShown, input.endDay);
  const isTrimmed = firstShown > input.startDay;
  const idealFrom = input.firstActivityDay
    ? laterDay(input.startDay, input.firstActivityDay)
    : input.startDay;
  const committed = plainBoardAt(
    plainReplay(input.tasks, input.timeZone)(idealFrom),
    input.stages,
  ).remaining;
  const idealOn = (day: string) => {
    if (day < idealFrom) return null;
    const length = daysBetween(idealFrom, input.endDay);
    const elapsed = daysBetween(idealFrom, day);
    const share = length <= 0 ? (elapsed <= 0 ? 1 : 0) : Math.max(0, 1 - elapsed / length);
    return { tasks: committed.tasks * share, minutes: committed.minutes * share };
  };
  const replay = plainReplay(input.tasks, input.timeZone);
  let previous = replay(addDays(days[0]!, -1));
  const counted = new Set<number>();
  const lastEstimate = new Map<number, number | null>();
  const result: ChartDayResponse[] = [];
  for (const day of days) {
    const ideal = idealOn(day);
    if (day > input.today) {
      result.push({ day, ideal, actual: null });
      continue;
    }
    const states = replay(day);
    const churn =
      day === input.startDay
        ? { added: noWork(), removed: noWork() }
        : plainChurn(previous, states);
    result.push({ day, ideal, actual: { ...plainBoardAt(states, input.stages), ...churn } });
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

const TIME_ZONE = 'America/Sao_Paulo';

const stages: ChartStage[] = [
  { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting' },
  { id: 'doing', name: 'Fazendo', timeBehaviour: 'counting' },
  { id: 'review', name: 'Revisão', timeBehaviour: 'paused' },
  { id: 'done', name: 'Entregue', timeBehaviour: 'done' },
  { id: 'aborted', name: 'Abortada', timeBehaviour: 'done' },
];

/** Days around a short sprint, so changes fall before, in and after it. */
const DAYS = everyDay('2026-10-25', '2026-11-12');

const change = fc.oneof(
  fc.record({
    kind: fc.constant('placed' as const),
    day: fc.constantFrom(...DAYS),
    hour: fc.integer({ min: 0, max: 23 }),
    // 'elsewhere' is a column the board does not list: it counts in the scope but no column.
    stageId: fc.constantFrom(
      'backlog',
      'doing',
      'review',
      'done',
      'aborted',
      'elsewhere',
      UNRECORDED_STAGE,
      null,
    ),
  }),
  fc.record({
    kind: fc.constant('estimated' as const),
    day: fc.constantFrom(...DAYS),
    hour: fc.integer({ min: 0, max: 23 }),
    estimateMinutes: fc.option(fc.integer({ min: 1, max: 2_000 })),
  }),
);

function at(day: string, hour: number): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + (hour + 3) * 3_600_000);
}

const histories = fc
  .tuple(fc.array(fc.array(change, { maxLength: 10 }), { maxLength: 12 }), fc.boolean())
  .map(([tasks, inOrder]) =>
    tasks.map((changes, index): TaskHistory => {
      const dated = changes.map((item): TaskChange =>
        item.kind === 'placed'
          ? { kind: 'placed', at: at(item.day, item.hour), stageId: item.stageId }
          : {
              kind: 'estimated',
              at: at(item.day, item.hour),
              estimateMinutes: item.estimateMinutes,
            },
      );
      // Histories come sorted by time; an unsorted one must still replay the same way.
      if (inOrder) dated.sort((first, second) => first.at.getTime() - second.at.getTime());
      return {
        taskId: `task-${index}`,
        number: index + 1,
        title: `Tarefa ${index + 1}`,
        changes: dated,
        firstWorkedAt: null,
      };
    }),
  );

const periods = fc
  .tuple(
    fc.constantFrom(...DAYS),
    fc.integer({ min: 0, max: 10 }),
    fc.integer({ min: -3, max: 14 }),
    fc.option(fc.constantFrom(...DAYS)),
  )
  .map(([startDay, length, todayOffset, firstActivityDay]) => ({
    startDay,
    endDay: addDays(startDay, length),
    today: addDays(startDay, todayOffset),
    firstActivityDay,
  }));

describe('the daily series, replayed day by day', () => {
  it('gives the same days as replaying every task on every day', () => {
    fc.assert(
      fc.property(histories, periods, (tasks, period) => {
        const input = { stages, tasks, timeZone: TIME_ZONE, ...period };
        expect(dailySeries(input)).toEqual(plainDailySeries(input));
      }),
      { numRuns: 3_000 },
    );
  });

  it('gives the same days when the period is longer than the days drawn', () => {
    fc.assert(
      fc.property(histories, (tasks) => {
        const input = {
          stages,
          tasks,
          timeZone: TIME_ZONE,
          startDay: '2025-06-01',
          endDay: '2026-11-08',
          today: '2026-11-05',
          firstActivityDay: '2026-10-25',
        };
        expect(dailySeries(input)).toEqual(plainDailySeries(input));
      }),
      { numRuns: 200 },
    );
  });
});
