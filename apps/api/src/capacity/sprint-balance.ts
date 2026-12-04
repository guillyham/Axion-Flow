// A sprint's balance, as the owner counted it in their spreadsheet (2026-12-03): the sprint's hours,
// minus the work each person has, minus the work nobody has yet, is what is left. Assigned work is
// each participant's load in the period (person-load.ts), so their other sprints count too. Work
// nobody has is the board's tasks without an assignee (a Revisão is first come, first served);
// planned work is the follow-ups not created yet and the Planejamento hours other boards' rules
// will create here (planned-rule-work.ts). Tasks only people outside the sprint have take none of
// its hours. People whose teams only do other task types, and that work, are apart, and so are the
// people left out of the capacity ("Conta na capacidade do sprint" off) with everything they have,
// and all test work (capacity-groups.ts): it is summed apart, shown but never taken from what is
// left. Each type's row carries its colour, the one its Tipo chip has (owner, 2026-12-04).
// A planned step someone was picked for (owner, 2026-12-03, option A) is in that person's load
// already (person-load.ts), so here it counts only when nobody was picked; one picked for someone
// outside the sprint takes none of its hours, as their tasks would not.
// outside the sprint takes none of its hours, as their tasks would not.
import {
  boardStages,
  taskAssignees,
  taskFollowups,
  taskTypes,
  tasks,
  timeEntries,
  teamMembers,
  teamTaskTypes,
  type Db,
} from '@rr/db';
import {
  taskLoadMinutes,
  type SprintBalance,
  type SprintBalanceType,
  type TaskTypeWorkKind,
} from '@rr/shared';
import { and, eq, gte, inArray, isNull, lte, notExists, sql } from 'drizzle-orm';
import { capacityGroups, countsInGroup, type CapacityGroup } from './capacity-groups.js';
import type { PersonTaskLoad } from './person-load.js';
import type { PlannedRuleWork } from './planned-rule-work.js';

export type BalanceParticipant = {
  userId: string;
  name: string;
  capacityMinutes: number;
  /** false: "Conta na capacidade do sprint" is off, so the person and their work are apart. */
  isCountedInCapacity: boolean;
  loads: readonly PersonTaskLoad[];
};

type Sprint = { id: string; companyId: string; startsOn: string; endsOn: string };

type WorkPart = 'assignedMinutes' | 'unassignedMinutes' | 'plannedMinutes';

type TypeInfo = { name: string; color: string | null; workKind: TaskTypeWorkKind | null };

/** A step not created yet: its type, its planned minutes and who was picked to do it. */
type PlannedStepWork = { typeId: string; minutes: number; plannedAssigneeId: string | null };

export async function readSprintBalance(
  db: Db,
  sprint: Sprint,
  participants: readonly BalanceParticipant[],
  ruleWork: readonly PlannedRuleWork[] = [],
): Promise<SprintBalance> {
  const [typesByPerson, typeInfo] = await Promise.all([
    teamTypesOf(
      db,
      participants.map((person) => person.userId),
    ),
    taskTypeInfo(db, sprint.companyId),
  ]);
  const testTypeIds = new Set(
    [...typeInfo].filter(([, type]) => type.workKind === 'test').map(([typeId]) => typeId),
  );
  const groups = capacityGroups(
    participants.map((person) => ({
      userId: person.userId,
      capacityMinutes: person.capacityMinutes,
      typeIds: typesByPerson.get(person.userId) ?? new Set(),
      isCountedInCapacity: person.isCountedInCapacity,
    })),
    testTypeIds,
  );
  const main = groups.find((group) => !group.isTesting && !group.isNotCounted);
  const others = groups.filter((group) => group !== main);
  const inMain = (typeId: string | null) =>
    main ? countsInGroup(typeId, main, others, testTypeIds) : !isTest(typeId, testTypeIds);
  const work = workByType(typeInfo);

  for (const person of participants) {
    const isMainPerson = main?.userIds.includes(person.userId) ?? false;
    // Everything a person apart has is apart; a main person's test work is apart too, by the same
    // rule as the work nobody has, so a type is on one side whoever holds it.
    for (const load of person.loads) {
      const isApart = !isMainPerson || !inMain(load.typeId);
      work.add(load.typeId, 'assignedMinutes', load.allocatedMinutes, isApart);
    }
  }
  for (const task of await unassignedWork(db, sprint))
    work.add(task.typeId, 'unassignedMinutes', task.minutes, !inMain(task.typeId));
  // A step with a person is in that person's load above, or on nobody here when they do not take
  // part; counting it again would count it twice.
  const nobodysPlanned = (planned: PlannedStepWork) => planned.plannedAssigneeId === null;
  for (const followup of (await plannedFollowups(db, sprint.id)).filter(nobodysPlanned))
    work.add(followup.typeId, 'plannedMinutes', followup.minutes, !inMain(followup.typeId));
  for (const planned of ruleWork.filter(nobodysPlanned))
    work.add(planned.typeId, 'plannedMinutes', planned.minutes, !inMain(planned.typeId));

  const types = work.biggestFirst();
  return {
    ...balanceTotals(main?.capacityMinutes ?? 0, types),
    byType: types,
    peopleApart: peopleApart(participants, others, typeInfo),
  };
}

/** The work by type, one row per type and side (the sprint's hours, or apart), as it is added. */
function workByType(typeInfo: ReadonlyMap<string, TypeInfo>) {
  const rows = new Map<string, SprintBalanceType>();
  const add = (typeId: string | null, part: WorkPart, minutes: number, isApart: boolean) => {
    if (minutes <= 0) return;
    const key = `${typeId ?? ''}:${isApart}`;
    const type = typeId === null ? undefined : typeInfo.get(typeId);
    const row = rows.get(key) ?? {
      typeName: type?.name ?? null,
      color: type?.color ?? null,
      workKind: type?.workKind ?? null,
      isApart,
      assignedMinutes: 0,
      unassignedMinutes: 0,
      plannedMinutes: 0,
    };
    row[part] += minutes;
    rows.set(key, row);
  };
  const biggestFirst = () => [...rows.values()].sort((a, b) => typeTotal(b) - typeTotal(a));
  return { add, biggestFirst };
}

/** The subtraction: the work in the sprint's hours comes out of them; the work apart is summed. */
function balanceTotals(capacityMinutes: number, types: readonly SprintBalanceType[]) {
  const inHours = types.filter((type) => !type.isApart);
  const assignedMinutes = sumOf(inHours, 'assignedMinutes');
  const unassignedMinutes = sumOf(inHours, 'unassignedMinutes');
  const plannedMinutes = sumOf(inHours, 'plannedMinutes');
  const apart = types.filter((type) => type.isApart);
  return {
    capacityMinutes,
    assignedMinutes,
    unassignedMinutes,
    plannedMinutes,
    apartMinutes: apart.reduce((sum, type) => sum + typeTotal(type), 0),
    freeMinutes: capacityMinutes - assignedMinutes - unassignedMinutes - plannedMinutes,
  };
}

function isTest(typeId: string | null, testTypeIds: ReadonlySet<string>): boolean {
  return typeId !== null && testTypeIds.has(typeId);
}

/** The participants of the other groups, with the types their teams do, by name. */
function peopleApart(
  participants: readonly BalanceParticipant[],
  others: readonly CapacityGroup[],
  typeInfo: ReadonlyMap<string, TypeInfo>,
) {
  return others.flatMap((group) =>
    participants
      .filter((person) => group.userIds.includes(person.userId))
      .map((person) => ({
        userId: person.userId,
        name: person.name,
        isCountedInCapacity: !group.isNotCounted,
        typeNames:
          group.typeIds === 'any'
            ? []
            : [...group.typeIds]
                .map((typeId) => typeInfo.get(typeId)?.name ?? '')
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b, 'pt-BR')),
      })),
  );
}

/** The task types of each person's teams (Equipes › Tipos de tarefa da equipe). */
async function teamTypesOf(db: Db, userIds: string[]) {
  const typesByPerson = new Map<string, Set<string>>();
  if (userIds.length === 0) return typesByPerson;
  const rows = await db
    .select({ userId: teamMembers.userId, typeId: teamTaskTypes.taskTypeId })
    .from(teamTaskTypes)
    .innerJoin(teamMembers, eq(teamMembers.teamId, teamTaskTypes.teamId))
    .where(inArray(teamMembers.userId, userIds));
  for (const row of rows) {
    const types = typesByPerson.get(row.userId) ?? new Set<string>();
    types.add(row.typeId);
    typesByPerson.set(row.userId, types);
  }
  return typesByPerson;
}

/** Each task type's name, colour (its share of the bar) and kind of work (test is apart). */
async function taskTypeInfo(db: Db, companyId: string): Promise<Map<string, TypeInfo>> {
  const rows = await db
    .select({
      id: taskTypes.id,
      name: taskTypes.name,
      color: taskTypes.color,
      workKind: taskTypes.workKind,
    })
    .from(taskTypes)
    .where(eq(taskTypes.companyId, companyId));
  return new Map(
    rows.map((row) => [row.id, { name: row.name, color: row.color, workKind: row.workKind }]),
  );
}

/**
 * The board's tasks nobody is assigned to, with what each takes from the sprint by the pool's
 * rule (packages/shared/src/capacity-load.ts): time worked in the sprint plus what is left.
 */
async function unassignedWork(db: Db, sprint: Sprint) {
  const inSprint = and(
    gte(timeEntries.workedOn, sprint.startsOn),
    lte(timeEntries.workedOn, sprint.endsOn),
  );
  const rows = await db
    .select({
      typeId: tasks.typeId,
      estimateMinutes: tasks.estimateMinutes,
      isOpen: sql<boolean>`${boardStages.timeBehaviour} <> 'done'`,
      workedSeconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)`,
      workedInSprintSeconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${inSprint}), 0)`,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(timeEntries, eq(timeEntries.taskId, tasks.id))
    .where(
      and(
        eq(tasks.boardId, sprint.id),
        notExists(
          db
            .select({ taskId: taskAssignees.taskId })
            .from(taskAssignees)
            .where(eq(taskAssignees.taskId, tasks.id)),
        ),
      ),
    )
    .groupBy(tasks.id, tasks.typeId, tasks.estimateMinutes, boardStages.timeBehaviour);
  return rows.map((task) => ({
    typeId: task.typeId,
    minutes: taskLoadMinutes({
      estimateMinutes: task.estimateMinutes,
      isOpen: task.isOpen,
      workedMinutes: Number(task.workedSeconds) / 60,
      workedInPeriodMinutes: Math.round(Number(task.workedInSprintSeconds) / 60),
    }),
  }));
}

/**
 * Follow-ups of the board's tasks not created yet, with their planned time and person, unless
 * aborted.
 */
async function plannedFollowups(db: Db, boardId: string) {
  const rows = await db
    .select({
      typeId: taskFollowups.typeId,
      minutes: taskFollowups.maxDurationMinutes,
      plannedAssigneeId: taskFollowups.plannedAssigneeId,
    })
    .from(taskFollowups)
    .innerJoin(tasks, eq(tasks.id, taskFollowups.taskId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(
      and(
        eq(tasks.boardId, boardId),
        isNull(taskFollowups.createdTaskId),
        eq(boardStages.isAborted, false),
      ),
    );
  return rows.map((row) => ({
    typeId: row.typeId,
    minutes: row.minutes ?? 0,
    plannedAssigneeId: row.plannedAssigneeId,
  }));
}

function typeTotal(type: SprintBalanceType): number {
  return type.assignedMinutes + type.unassignedMinutes + type.plannedMinutes;
}

function sumOf(types: readonly SprintBalanceType[], part: WorkPart): number {
  return types.reduce((sum, type) => sum + type[part], 0);
}
