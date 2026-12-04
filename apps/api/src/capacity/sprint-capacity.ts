// Derived sprint balances. Read only the board's task columns needed here, never descriptions/history.
// What a task takes from a person or the pool follows packages/shared/src/capacity-load.ts.
import {
  boards,
  sprintParticipants as selectedParticipants,
  activePeopleWhoSeeBoard,
  boardStages,
  users,
  teamMembers,
  teamTaskTypes,
  tasks,
  timeEntries,
  taskAssignees,
  taskFollowups,
  visibleBoardIds,
  visibleProjectIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  taskLoadMinutes,
  type Actor,
  type BoardCapacityResponse,
  type SprintParticipantCapacity,
} from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, notExists, sql, sum } from 'drizzle-orm';
import { actorCan } from '../commands/permissions.js';
import { userActor } from '../commands/users.js';
import { participantCalendars } from './calendars.js';
import { readPeriodLoads, totalLoad, workingMinutesOf } from './person-load.js';
import { plannedRuleWork } from './planned-rule-work.js';
import { readSprintBalance } from './sprint-balance.js';

export async function sprintParticipants(db: Db, boardId: string, companyId: string) {
  const selected = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      companyId: users.companyId,
      isCountedInCapacity: selectedParticipants.isCountedInCapacity,
    })
    .from(selectedParticipants)
    .innerJoin(users, eq(users.id, selectedParticipants.userId))
    .where(
      and(
        eq(selectedParticipants.boardId, boardId),
        eq(selectedParticipants.companyId, companyId),
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    )
    .orderBy(users.name, users.id);
  if (!selected.length) return [];
  const eligible = new Set(await activePeopleWhoSeeBoard(db, companyId, boardId));
  return selected.filter((person) => eligible.has(person.id));
}

/**
 * The sprint pool's estimated work, each task of the board once, by the same rule as a person's
 * load (packages/shared/src/capacity-load.ts) but with everyone's time: time worked on the
 * board's tasks during the sprint, plus what is left of each open task's estimate. Pending
 * follow-ups of tasks that were not aborted also reserve their planned time; created follow-ups
 * use their own estimate on their current board. Both are read together so creating a follow-up
 * cannot briefly count it twice.
 */
async function boardPool(db: Db, board: { id: string; startsOn: string; endsOn: string }) {
  const inSprint = and(
    gte(timeEntries.workedOn, board.startsOn),
    lte(timeEntries.workedOn, board.endsOn),
  );
  const timeByTask = db
    .select({
      taskId: timeEntries.taskId,
      workedSeconds: sql<string>`sum(${timeEntries.durationSeconds})`.as('worked_seconds'),
      workedInSprintSeconds:
        sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${inSprint}), 0)`.as(
          'worked_in_sprint_seconds',
        ),
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .where(eq(tasks.boardId, board.id))
    .groupBy(timeEntries.taskId)
    .as('time_by_task');
  const reservations = db
    .select({
      taskId: taskFollowups.taskId,
      plannedMinutes: sum(taskFollowups.maxDurationMinutes).as('planned_minutes'),
    })
    .from(taskFollowups)
    .where(isNull(taskFollowups.createdTaskId))
    .groupBy(taskFollowups.taskId)
    .as('reservations');
  const rows = await db
    .select({
      estimateMinutes: tasks.estimateMinutes,
      isOpen: sql<boolean>`${boardStages.timeBehaviour} <> 'done'`,
      isAborted: boardStages.isAborted,
      workedSeconds: timeByTask.workedSeconds,
      workedInSprintSeconds: timeByTask.workedInSprintSeconds,
      plannedMinutes: reservations.plannedMinutes,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(timeByTask, eq(timeByTask.taskId, tasks.id))
    .leftJoin(reservations, eq(reservations.taskId, tasks.id))
    .where(eq(tasks.boardId, board.id));
  let estimatedMinutes = 0;
  let tasksWithoutEstimate = 0;
  for (const task of rows) {
    estimatedMinutes += taskLoadMinutes({
      estimateMinutes: task.estimateMinutes,
      isOpen: task.isOpen,
      workedMinutes: Number(task.workedSeconds ?? 0) / 60,
      workedInPeriodMinutes: Math.round(Number(task.workedInSprintSeconds ?? 0) / 60),
    });
    if (!task.isAborted) estimatedMinutes += Number(task.plannedMinutes ?? 0);
    if (task.isOpen && task.estimateMinutes === null) tasksWithoutEstimate += 1;
  }
  return { estimatedMinutes, tasksWithoutEstimate };
}

/**
 * Backlog tasks that fit the person's free minutes, from one sprint board or, for a week, from
 * every board they see. Both the viewer and the recipient must be able to see each task.
 */
export async function suggestions(
  db: Db,
  viewer: Actor,
  scope: { boardId: string } | 'everyVisibleBoard',
  person: Pick<typeof users.$inferSelect, 'id' | 'name' | 'role' | 'companyId'>,
  free: number,
) {
  if (free < 0) return [];
  const recipient = userActor(person);
  if (scope !== 'everyVisibleBoard') {
    const [visibleBoard] = await db
      .select({ id: boards.id })
      .from(boards)
      .where(and(eq(boards.id, scope.boardId), inArray(boards.id, visibleBoardIds(db, recipient))));
    if (!visibleBoard) return [];
  }
  const boardCondition =
    scope === 'everyVisibleBoard'
      ? inArray(tasks.boardId, visibleBoardIds(db, recipient))
      : eq(tasks.boardId, scope.boardId);
  const types = await db
    .select({ id: teamTaskTypes.taskTypeId })
    .from(teamTaskTypes)
    .innerJoin(teamMembers, eq(teamMembers.teamId, teamTaskTypes.teamId))
    .where(eq(teamMembers.userId, person.id));
  const allowedTypes = new Set(types.map((type) => type.id));
  const candidates = await db
    .select({
      number: tasks.number,
      title: tasks.title,
      estimateMinutes: tasks.estimateMinutes,
      isUrgent: tasks.isUrgent,
      desiredDueAt: tasks.desiredDueAt,
      typeId: tasks.typeId,
      createdBy: tasks.createdBy,
      boardName: boards.name,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .where(
      and(
        boardCondition,
        eq(boardStages.isFixed, true),
        isNotNull(tasks.estimateMinutes),
        lte(tasks.estimateMinutes, free),
        visibleTasks(db, viewer),
        // Project access is stricter for recommendations than for merely reading board tasks.
        inArray(tasks.projectId, visibleProjectIds(db, recipient)),
        notExists(
          db
            .select({ id: taskAssignees.taskId })
            .from(taskAssignees)
            .where(eq(taskAssignees.taskId, tasks.id)),
        ),
      ),
    );
  const [editOthers, workOwn] = await Promise.all([
    actorCan(db, viewer, 'tasks.edit_others'),
    actorCan(db, viewer, 'tasks.work_on_own'),
  ]);
  return candidates
    .filter((task) => !allowedTypes.size || (task.typeId !== null && allowedTypes.has(task.typeId)))
    .sort(
      (a, b) =>
        b.estimateMinutes! - a.estimateMinutes! ||
        Number(b.isUrgent) - Number(a.isUrgent) ||
        (a.desiredDueAt?.getTime() ?? Infinity) - (b.desiredDueAt?.getTime() ?? Infinity) ||
        a.number - b.number,
    )
    .map((task) => ({
      number: task.number,
      title: task.title,
      estimateMinutes: task.estimateMinutes!,
      isUrgent: task.isUrgent,
      desiredDueAt: task.desiredDueAt?.toISOString() ?? null,
      boardName: task.boardName,
      canAssign: editOthers || (task.createdBy === viewer.userId && workOwn),
    }));
}

export async function readBoardCapacity(
  db: Db,
  viewer: Actor,
  board: typeof boards.$inferSelect,
  options: { suggestionsFor?: string | false; now?: Date } = {},
): Promise<BoardCapacityResponse> {
  const base = {
    boardId: board.id,
    name: board.name,
    isSprint: board.isSprint,
    startsOn: board.sprintStartsOn,
    endsOn: board.sprintEndsOn,
  };
  if (!board.isSprint || !board.sprintStartsOn || !board.sprintEndsOn)
    return {
      ...base,
      capacityMinutes: null,
      freeMinutes: null,
      estimatedMinutes: 0,
      tasksWithoutEstimate: 0,
      participants: [],
      balance: null,
    };
  const sprint = { startsOn: board.sprintStartsOn, endsOn: board.sprintEndsOn };
  const people = await sprintParticipants(db, board.id, board.companyId);
  const peopleIds = people.map((person) => person.id);
  const calendars = await participantCalendars(db, peopleIds, board.companyId);
  const [pool, loads] = await Promise.all([
    boardPool(db, { id: board.id, ...sprint }),
    readPeriodLoads(db, viewer, {
      userIds: peopleIds,
      period: sprint,
      calendars,
      now: options.now,
    }),
  ]);
  const participants: SprintParticipantCapacity[] = [];
  for (const person of people) {
    const capacityMinutes = workingMinutesOf(calendars, person.id)(sprint);
    const personLoads = loads.get(person.id) ?? [];
    const allocatedMinutes = totalLoad(personLoads);
    const freeMinutes = capacityMinutes - allocatedMinutes;
    const offer =
      options.suggestionsFor !== false &&
      (!options.suggestionsFor || options.suggestionsFor === person.id);
    participants.push({
      userId: person.id,
      name: person.name,
      isCountedInCapacity: person.isCountedInCapacity,
      capacityMinutes,
      allocatedMinutes,
      freeMinutes,
      tasks: personLoads.map(({ boardId, typeId: _typeId, ...task }) => ({
        ...task,
        isOnThisBoard: boardId === board.id,
        hasEstimate: task.estimateMinutes !== null,
      })),
      suggestions: offer
        ? await suggestions(db, viewer, { boardId: board.id }, person, freeMinutes)
        : [],
    });
  }
  // People left out of the sprint's capacity ("Conta na capacidade do sprint" off) stay listed,
  // but their hours are not the sprint's.
  const capacityMinutes = participants
    .filter((person) => person.isCountedInCapacity)
    .reduce((sum, person) => sum + person.capacityMinutes, 0);
  const sprintBoard = { id: board.id, companyId: board.companyId, ...sprint };
  const ruleWork = await db.transaction((tx) =>
    plannedRuleWork(tx, viewer, sprintBoard, options.now ?? new Date()),
  );
  const balance = await readSprintBalance(
    db,
    sprintBoard,
    participants.map((person) => ({ ...person, loads: loads.get(person.userId) ?? [] })),
    ruleWork,
  );
  return {
    ...base,
    capacityMinutes,
    estimatedMinutes: pool.estimatedMinutes,
    freeMinutes: capacityMinutes - pool.estimatedMinutes,
    tasksWithoutEstimate: pool.tasksWithoutEstimate,
    participants,
    balance,
  };
}
