// A person's capacity this week, for when no sprint runs for them (Equipes › Capacidade): their
// work schedule over the company's current week (Monday to Sunday), minus time off and holidays,
// through the same `sprintCapacityMinutes` the sprint pool uses. Allocation: each assignee carries
// the full estimate of every open task (not in a `done` stage, which includes aborted ones). Only
// tasks the viewer sees count, like the overview's task counts.
//
// Each task also says how much of that estimate the person already worked and how much is left
// (owner, 2026-12-03). The week keeps counting the whole estimate rather than the sprint's
// "worked in the period plus what is left": a week has no board whose dates say which worked time
// belongs to it, and the Equipes bars and suggestions would change meaning. So the worked part is
// shown inside the estimate (`weekTaskLoad`), and time past the estimate is flagged, not added.
// The capacity dialog also lists those tasks, biggest first, under the occupancy ring, as it does
// for a sprint participant (owner, 2026-12-03: the week view uses the same design).
import {
  boards,
  boardStages,
  taskAssignees,
  tasks,
  timeEntries,
  userWorkSchedules,
  users,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  localDate,
  sprintCapacityMinutes,
  weekContaining,
  weekTaskLoad,
  type Actor,
  type CapacityTaskLoad,
  type WeekCapacity,
  type WeekCapacityWithSuggestions,
} from '@rr/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { companyTimeZone } from '../commands/company-time-zone.js';
import { participantCalendars } from './calendars.js';
import { suggestions } from './sprint-capacity.js';
import { readRunningDays, secondsById } from '../time/running-time.js';
import { taskIsInStageOf } from './task-stage-kinds.js';

/** The company's civil day (`YYYY-MM-DD`) at `now`. */
export async function companyToday(db: Db, companyId: string, now: Date): Promise<string> {
  return localDate(now, await companyTimeZone(db, companyId));
}

/**
 * Who among `userIds` has saved a work schedule. Without one, capacity counts the 8 h
 * Monday-to-Friday default, and the Equipes bar marks it as "Jornada padrão".
 */
export async function peopleWithWorkSchedule(db: Db, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ userId: userWorkSchedules.userId })
    .from(userWorkSchedules)
    .where(inArray(userWorkSchedules.userId, userIds));
  return new Set(rows.map((row) => row.userId));
}

/**
 * The open, visible tasks with an estimate assigned to each of `userIds`, biggest first: each
 * takes its full estimate from every assignee, split into what that assignee worked and what is left.
 */
async function openTaskLoads(
  db: Db,
  viewer: Actor,
  userIds: string[],
  now: Date,
): Promise<Map<string, CapacityTaskLoad[]>> {
  // A person's running timer counts to now, as on the task's card.
  const running = secondsById(
    await readRunningDays(db, viewer.companyId, now, inArray(timeEntries.userId, userIds)),
    (day) => `${day.userId} ${day.taskId}`,
  );
  const rows = await db
    .select({
      userId: taskAssignees.userId,
      taskId: tasks.id,
      number: tasks.number,
      title: tasks.title,
      boardName: boards.name,
      estimateMinutes: tasks.estimateMinutes,
      workedSeconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)`,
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
        ne(boardStages.timeBehaviour, 'done'),
        // The row rule, not `id IN (visibleTaskIds)`, which builds every visible task first.
        visibleTasks(db, viewer),
      ),
    )
    .groupBy(
      taskAssignees.userId,
      tasks.id,
      tasks.number,
      tasks.title,
      tasks.estimateMinutes,
      boards.name,
    );
  const loads = new Map<string, CapacityTaskLoad[]>();
  for (const row of rows) {
    if (!row.estimateMinutes) continue;
    const personLoads = loads.get(row.userId) ?? [];
    const runningSeconds = running.get(`${row.userId} ${row.taskId}`) ?? 0;
    personLoads.push({
      number: row.number,
      title: row.title,
      boardName: row.boardName,
      // A week has no board of its own, so no task is "on another sprint".
      isOnThisBoard: true,
      hasEstimate: true,
      estimateMinutes: row.estimateMinutes,
      isOpen: true,
      // A week counts only assigned tasks (owner, 2026-12-03: planned steps count in sprints).
      isPlanned: false,
      ...weekTaskLoad({
        estimateMinutes: row.estimateMinutes,
        workedMinutes: (Number(row.workedSeconds) + runningSeconds) / 60,
      }),
    });
    loads.set(row.userId, personLoads);
  }
  for (const personLoads of loads.values())
    personLoads.sort((a, b) => b.allocatedMinutes - a.allocatedMinutes || a.number - b.number);
  return loads;
}

/**
 * Minutes of the open, visible tasks with an estimate assigned to each of `userIds`. A week's
 * allocation is each task's whole estimate (`weekTaskLoad`), so the Equipes bars need only this
 * sum, one row per person: listing every task with its time read 11,000 rows for an administrator
 * on 80,000 tasks (docs/reports/2026-12-03-scale-simulation.md, Equipes). The open tasks come from
 * their stages' index alone (task-stage-kinds.ts), never from reading every task.
 */
async function openEstimateTotals(
  db: Db,
  viewer: Actor,
  userIds: string[],
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      userId: taskAssignees.userId,
      minutes: sql<string>`sum(${tasks.estimateMinutes})`,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .where(
      and(
        inArray(taskAssignees.userId, userIds),
        taskIsInStageOf(db, 'open'),
        // Without an estimate (null or 0) a task takes nothing, as openTaskLoads skips it.
        ne(tasks.estimateMinutes, 0),
        visibleTasks(db, viewer),
      ),
    )
    .groupBy(taskAssignees.userId);
  return new Map(rows.map((row) => [row.userId, Number(row.minutes)]));
}

/** A person's week with the tasks behind its allocated hours. */
type WeekWithTasks = { capacity: WeekCapacity; tasks: CapacityTaskLoad[] };

/** What every week of `userIds` is counted from: who they are, the week and their calendars. */
async function weekBasis(db: Db, viewer: Actor, userIds: string[], now: Date) {
  if (userIds.length === 0) return null;
  const people = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, userIds),
        eq(users.companyId, viewer.companyId),
        eq(users.isBot, false),
      ),
    );
  const ids = people.map((person) => person.id);
  if (ids.length === 0) return null;
  const period = weekContaining(await companyToday(db, viewer.companyId, now));
  const [calendar, scheduled] = await Promise.all([
    // The week's hours count its own days alone, so only the time off that meets them is read.
    participantCalendars(db, ids, viewer.companyId, { timeOffDuring: period }),
    peopleWithWorkSchedule(db, ids),
  ]);
  return { ids, period, calendar, scheduled };
}

type WeekBasis = NonNullable<Awaited<ReturnType<typeof weekBasis>>>;

/** One person's week, from their hours this week and what is allocated to them. */
function weekCapacityOf(basis: WeekBasis, id: string, allocatedMinutes: number): WeekCapacity {
  const { period, calendar, scheduled } = basis;
  // An empty schedule makes sprintCapacityMinutes use the default week, as sprint pools do.
  const capacityMinutes = sprintCapacityMinutes({
    ...period,
    schedule: calendar.schedules.filter((day) => day.userId === id),
    timeOff: calendar.timeOff.filter((off) => off.userId === id),
    holidays: calendar.holidayRows.filter((day) => day.userId === null || day.userId === id),
  })!;
  return {
    ...period,
    hasWorkSchedule: scheduled.has(id),
    capacityMinutes,
    allocatedMinutes,
    freeMinutes: capacityMinutes - allocatedMinutes,
  };
}

/** This week's capacity of each person in `userIds` who is not a bot, by user id. */
export async function readWeekCapacities(
  db: Db,
  viewer: Actor,
  userIds: string[],
  now: Date,
): Promise<Map<string, WeekCapacity>> {
  const result = new Map<string, WeekCapacity>();
  const basis = await weekBasis(db, viewer, userIds, now);
  if (basis === null) return result;
  const totals = await openEstimateTotals(db, viewer, basis.ids);
  for (const id of basis.ids) result.set(id, weekCapacityOf(basis, id, totals.get(id) ?? 0));
  return result;
}

/** Each person's week with the tasks behind it, for the capacity dialog. */
async function readWeeksWithTasks(
  db: Db,
  viewer: Actor,
  userIds: string[],
  now: Date,
): Promise<Map<string, WeekWithTasks>> {
  const result = new Map<string, WeekWithTasks>();
  const basis = await weekBasis(db, viewer, userIds, now);
  if (basis === null) return result;
  const loads = await openTaskLoads(db, viewer, basis.ids, now);
  for (const id of basis.ids) {
    const personLoads = loads.get(id) ?? [];
    const allocatedMinutes = personLoads.reduce((sum, task) => sum + task.allocatedMinutes, 0);
    result.set(id, { capacity: weekCapacityOf(basis, id, allocatedMinutes), tasks: personLoads });
  }
  return result;
}

/** A week spans every board the person sees, so its suggestions are capped to stay readable. */
export const WEEK_SUGGESTION_LIMIT = 20;

/**
 * One person's week with the Backlog tasks that fit its free hours, from every board both the
 * viewer and the person see (the capacity dialog when no sprint runs for them). null for bots.
 */
export async function readWeekWithSuggestions(
  db: Db,
  viewer: Actor,
  userId: string,
  now: Date,
  options: { suggest: boolean },
): Promise<WeekCapacityWithSuggestions | null> {
  const weekWithTasks = (await readWeeksWithTasks(db, viewer, [userId], now)).get(userId);
  if (!weekWithTasks) return null;
  const week = { ...weekWithTasks.capacity, tasks: weekWithTasks.tasks };
  if (!options.suggest) return { ...week, suggestions: [] };
  const [person] = await db
    .select({ id: users.id, name: users.name, role: users.role, companyId: users.companyId })
    .from(users)
    .where(eq(users.id, userId));
  const fitting = await suggestions(db, viewer, 'everyVisibleBoard', person!, week.freeMinutes);
  return { ...week, suggestions: fitting.slice(0, WEEK_SUGGESTION_LIMIT) };
}
