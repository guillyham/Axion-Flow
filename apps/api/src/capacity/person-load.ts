// What each person already has in a period: the tasks assigned to them on sprint boards whose
// dates meet the period, each with the minutes it takes from their capacity there. The rule per
// task (time worked in the period, plus what is left of an open task's estimate, another
// sprint's remainder by its share of the period) is in packages/shared/src/capacity-load.ts.
//
// While a sprint runs, the period is its days ahead, from today (`countingWindow` in
// capacity-load.ts; owner, 2026-12-10): time worked counts from today, and another sprint's
// remainder by the share of its own days ahead that falls in the period (`from`).
//
// Boards that are not sprints have no period, so their tasks never count against a sprint: that
// is where imported Runrun.it work without dates lives. Only tasks the viewer sees count, so a
// sprint's own board always counts whole and nothing about a hidden board shows through totals.
//
// A step of Tarefas encadeadas not created yet that someone was picked to do counts on that
// person too, as a planned row in the sprint it will be created on (owner, 2026-12-03, option A;
// planned-person-work.ts): with nothing worked on it yet, its hours are what is left to do. So
// Capacidade, the sprint balance, Equipes and the suggestions, which all read this load, agree.
// Once the step's task exists the real task replaces the row.
import {
  boardStages,
  boards,
  taskAssignees,
  tasks,
  timeEntries,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  daysFrom,
  periodShare,
  sprintCapacityMinutes,
  sprintTaskLoad,
  type Actor,
  type CivilPeriod,
  type TaskLoadSplit,
} from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { participantCalendars } from './calendars.js';
import { readRunningDays, totalSeconds } from '../time/running-time.js';
import { plannedPersonWork } from './planned-person-work.js';

/** A task the person has in the period, its hours split into worked and still to do. */
export type PersonTaskLoad = TaskLoadSplit & {
  number: number;
  title: string;
  boardId: string;
  boardName: string;
  /** For the sprint balance by task type; not part of the task rows people read. */
  typeId: string | null;
  estimateMinutes: number | null;
  isOpen: boolean;
  /** A step not created yet ("prevista"): `number` is the task whose plan holds it. */
  isPlanned: boolean;
};

type Calendars = Awaited<ReturnType<typeof participantCalendars>>;

/** The person's working minutes over any days, from their schedule, time off and holidays. */
export function workingMinutesOf(calendars: Calendars, userId: string) {
  const schedule = calendars.schedules.filter((day) => day.userId === userId);
  const timeOff = calendars.timeOff.filter((off) => off.userId === userId);
  const holidays = calendars.holidayRows.filter(
    (day) => day.userId === null || day.userId === userId,
  );
  return (days: CivilPeriod) =>
    sprintCapacityMinutes({ ...days, schedule, timeOff, holidays }) ?? 0;
}

/**
 * Each person's tasks in `period`, biggest first, leaving out tasks that take nothing. Tasks of
 * `period`'s own sprint board have a share of 1, like any sprint inside the period. With `from`
 * (today, the company's day), each sprint's remainder is spread over its days from then on only:
 * what is left to do can only be done in the days ahead.
 */
export async function readPeriodLoads(
  db: Db,
  viewer: Actor,
  input: {
    userIds: string[];
    period: CivilPeriod;
    calendars: Calendars;
    now?: Date;
    from?: string;
  },
): Promise<Map<string, PersonTaskLoad[]>> {
  const loads = new Map<string, PersonTaskLoad[]>();
  if (input.userIds.length === 0) return loads;
  const now = input.now ?? new Date();
  const [rows, running, plannedSteps] = await Promise.all([
    assignedSprintWork(db, viewer, input.userIds, input.period),
    readRunningDays(db, viewer.companyId, now, inArray(timeEntries.userId, input.userIds)),
    plannedPersonWork(db, viewer, { userIds: input.userIds, period: input.period, now }),
  ]);
  const workingMinutes = new Map(
    input.userIds.map((userId) => [userId, workingMinutesOf(input.calendars, userId)]),
  );
  const shareOf = (userId: string, sprint: { sprintStartsOn: string; sprintEndsOn: string }) => {
    const days = { startsOn: sprint.sprintStartsOn, endsOn: sprint.sprintEndsOn };
    const ahead = input.from ? daysFrom(days, input.from) : days;
    return ahead ? periodShare(ahead, input.period, workingMinutes.get(userId)!) : 0;
  };
  const add = (userId: string, load: PersonTaskLoad) => {
    if (load.allocatedMinutes <= 0) return;
    loads.set(userId, [...(loads.get(userId) ?? []), load]);
  };
  for (const row of rows) {
    // The person's running timer on the task counts to now, as the time of the task's card does.
    const runningOnTask = running.filter(
      (day) => day.taskId === row.taskId && day.userId === row.userId,
    );
    const runningInPeriod = runningOnTask.filter(
      ({ workedOn }) =>
        workedOn >= input.period.startsOn &&
        workedOn <= input.period.endsOn &&
        workedOn >= row.sprintStartsOn! &&
        workedOn <= row.sprintEndsOn!,
    );
    const workedSeconds = Number(row.workedSeconds) + totalSeconds(runningOnTask);
    const workedInPeriodSeconds = Number(row.workedInPeriodSeconds) + totalSeconds(runningInPeriod);
    const split = sprintTaskLoad({
      estimateMinutes: row.estimateMinutes,
      isOpen: row.isOpen,
      workedMinutes: workedSeconds / 60,
      workedInPeriodMinutes: Math.round(workedInPeriodSeconds / 60),
      share: shareOf(row.userId, {
        sprintStartsOn: row.sprintStartsOn!,
        sprintEndsOn: row.sprintEndsOn!,
      }),
    });
    add(row.userId, {
      number: row.number,
      title: row.title,
      boardId: row.boardId,
      boardName: row.boardName,
      typeId: row.typeId,
      estimateMinutes: row.estimateMinutes,
      isOpen: row.isOpen,
      isPlanned: false,
      ...split,
    });
  }
  for (const step of plannedSteps) {
    const split = sprintTaskLoad({
      estimateMinutes: step.minutes,
      isOpen: true,
      workedMinutes: 0,
      workedInPeriodMinutes: 0,
      share: shareOf(step.userId, step),
    });
    add(step.userId, {
      number: step.number,
      title: step.title,
      boardId: step.boardId,
      boardName: step.boardName,
      typeId: step.typeId,
      estimateMinutes: step.minutes,
      isOpen: true,
      isPlanned: true,
      ...split,
    });
  }
  for (const personLoads of loads.values())
    personLoads.sort((a, b) => b.allocatedMinutes - a.allocatedMinutes || a.number - b.number);
  return loads;
}

/** The sum of a person's task loads. */
export function totalLoad(personLoads: readonly PersonTaskLoad[] | undefined): number {
  return (personLoads ?? []).reduce((sum, task) => sum + task.allocatedMinutes, 0);
}

/**
 * One row per task and assignee on a sprint board that meets the period, with the assignee's time
 * on it in all and on the days the period and that sprint share. Delivered tasks only come when
 * the person worked on them in those days; open ones always.
 */
async function assignedSprintWork(db: Db, viewer: Actor, userIds: string[], period: CivilPeriod) {
  const sharedDays = and(
    sql`${timeEntries.workedOn} >= greatest(${boards.sprintStartsOn}, ${period.startsOn}::date)`,
    sql`${timeEntries.workedOn} <= least(${boards.sprintEndsOn}, ${period.endsOn}::date)`,
  );
  const workedInPeriodSeconds = sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${sharedDays}), 0)`;
  const isOpen = sql<boolean>`${boardStages.timeBehaviour} <> 'done'`;
  return db
    .select({
      userId: taskAssignees.userId,
      taskId: tasks.id,
      number: tasks.number,
      title: tasks.title,
      typeId: tasks.typeId,
      estimateMinutes: tasks.estimateMinutes,
      boardId: boards.id,
      boardName: boards.name,
      sprintStartsOn: boards.sprintStartsOn,
      sprintEndsOn: boards.sprintEndsOn,
      isOpen,
      workedSeconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)`,
      workedInPeriodSeconds,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(
      timeEntries,
      and(eq(timeEntries.taskId, tasks.id), eq(timeEntries.userId, taskAssignees.userId)),
    )
    .where(
      and(
        inArray(taskAssignees.userId, userIds),
        eq(boards.isSprint, true),
        isNotNull(boards.sprintStartsOn),
        isNotNull(boards.sprintEndsOn),
        lte(boards.sprintStartsOn, period.endsOn),
        gte(boards.sprintEndsOn, period.startsOn),
        visibleTasks(db, viewer),
      ),
    )
    .groupBy(
      taskAssignees.userId,
      tasks.id,
      tasks.number,
      tasks.title,
      tasks.typeId,
      tasks.estimateMinutes,
      boards.id,
      boards.name,
      boards.sprintStartsOn,
      boards.sprintEndsOn,
      boardStages.timeBehaviour,
    )
    .having(sql`${isOpen} or ${workedInPeriodSeconds} > 0`);
}
