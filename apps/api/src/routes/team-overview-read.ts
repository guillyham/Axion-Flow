// The reads behind `GET /teams/overview` (spec §18, the top bar's Equipes): the teams the viewer
// sees, their active people, and for each person the tasks the viewer sees that are theirs. The
// screen asks for it in three parts, people, capacity and tasks (`/teams/overview/people` and so
// on), so the teams draw at once and the slower counts fill in as they arrive (2026-12-09).
//
// "Working on now" (Em andamento): there are no timers yet, so it is the person's open task in
// a `counting` stage (spec §19: the stages where work happens) that went into its stage last. When
// timers arrive, the task whose timer runs comes first. "Went into its stage" is the task's last
// `task.moved` event; a task created straight into the stage has none, so its creation counts.
import {
  clients,
  events,
  isTaskMove,
  projects,
  taskAssignees,
  tasks,
  teamMembers,
  teams,
  users,
  visibleTasks,
  visibleTeamIds,
  visibleUserIds,
  type Db,
} from '@rr/db';
import type {
  Actor,
  OverviewPersonTasksResponse,
  OverviewTaskResponse,
  TeamOverviewCapacityResponse,
  TeamOverviewPeopleResponse,
  TeamOverviewResponse,
  TeamOverviewTasksResponse,
} from '@rr/shared';
import { OVERVIEW_LIST_LIMIT } from '@rr/shared';
import { and, asc, desc, eq, inArray, max, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { overviewCapacities } from '../capacity/overview-capacity.js';
import { taskIsInStageOf } from '../capacity/task-stage-kinds.js';

/** How far back "delivered" looks. */
export const DELIVERED_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A task in one of the lists under a count (Abertas, Entregues). */
type ListedTask = {
  number: number;
  title: string;
  isUrgent: boolean;
  desiredDueAt: Date | null;
};

function toOverviewTask(task: ListedTask): OverviewTaskResponse {
  return {
    number: task.number,
    title: task.title,
    isUrgent: task.isUrgent,
    desiredDueAt: task.desiredDueAt?.toISOString() ?? null,
  };
}

/** The teams the viewer sees, not archived, by name, with their active people the viewer sees. */
async function teamsWithPeople(db: Db, actor: Actor) {
  const teamRows = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(and(inArray(teams.id, visibleTeamIds(db, actor)), eq(teams.isArchived, false)))
    .orderBy(asc(teams.name), asc(teams.id));
  if (teamRows.length === 0) return { teamRows, memberRows: [] };
  const memberRows = await db
    .select({
      teamId: teamMembers.teamId,
      userId: users.id,
      name: users.name,
      isManager: teamMembers.isManager,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(
      and(
        inArray(
          teamMembers.teamId,
          teamRows.map((team) => team.id),
        ),
        inArray(users.id, visibleUserIds(db, actor)),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    )
    .orderBy(asc(users.name), asc(users.id));
  return { teamRows, memberRows };
}

/**
 * When the task last moved between stages: its newest `task.moved` event, null if it never moved.
 * `isTaskMove` is the predicate of `events_task_moves_idx`, so the newest move is read from that
 * index alone rather than by going through the task's whole history.
 */
function lastMoveOf(db: Db) {
  const lastMove = db
    .select({ at: max(events.occurredAt) })
    .from(events)
    .where(and(eq(events.entityId, tasks.id), isTaskMove));
  return sql<Date | null>`(${lastMove})`.mapWith(events.occurredAt);
}

/** One person's list under a count: its first tasks by number, and how many there are in all. */
type PersonList = { tasks: ListedTask[]; count: number; lateCount: number; urgentCount: number };

/**
 * Cuts rows that are already one person's list each into at most OVERVIEW_LIST_LIMIT tasks per
 * person, lowest number first, with each person's counts, in PostgreSQL: a person can have
 * thousands of open tasks, and sending them all is what made the overview take 15–30 s in a company
 * of 800,000 tasks (docs/reports/2026-12-03-scale-simulation.md). The person is compared with
 * collation "C": ids are plain ASCII, and the database's case-folding collation makes grouping
 * hundreds of thousands of rows several times slower.
 *
 * Open tasks come from `tasks_stage_work_idx` alone, which holds what the counts and the order
 * need but not the title: their titles are then read for the tasks that make the lists, each by
 * its primary key, not for every task counted (docs/reports/2026-12-09-teams-load.md). A subquery
 * per listed task on purpose: as a join, PostgreSQL read the whole table when the lists were long.
 */
async function firstOfEachList(
  db: Db,
  list: { rows: SQL; titles: 'inRows' | 'lookedUp' },
  now: Date,
): Promise<Map<string, PersonList>> {
  const title =
    list.titles === 'inRows'
      ? sql``
      : sql`, (select ${tasks.title} from ${tasks} where ${tasks.id} = ranked."id") as "title"`;
  const result = await db.execute<
    ListedTask & {
      userId: string;
      positionInList: string;
      count: string;
      lateCount: string;
      urgentCount: string;
    }
  >(sql`
    select ranked.*${title} from (
      select listed.*,
        row_number() over person_list as "positionInList",
        count(*) over person as "count",
        count(*) filter (where listed."desiredDueAt" < ${now}) over person as "lateCount",
        count(*) filter (where listed."isUrgent") over person as "urgentCount"
      from (${list.rows}) as listed
      window person as (partition by listed."userId" collate "C"),
        person_list as (partition by listed."userId" collate "C" order by listed."number")
    ) as ranked
    where ranked."positionInList" <= ${OVERVIEW_LIST_LIMIT}
    order by ranked."number"`);
  const lists = new Map<string, PersonList>();
  for (const row of result.rows) {
    const list = lists.get(row.userId) ?? {
      tasks: [],
      count: Number(row.count),
      lateCount: Number(row.lateCount),
      urgentCount: Number(row.urgentCount),
    };
    list.tasks.push({
      number: row.number,
      title: row.title,
      isUrgent: row.isUrgent,
      desiredDueAt: asDate(row.desiredDueAt),
    });
    lists.set(row.userId, list);
  }
  return lists;
}

/** A timestamp as `db.execute` hands it back: a string, or a Date, or null. */
function asDate(value: Date | string | null): Date | null {
  if (value === null) return null;
  return value instanceof Date ? value : new Date(value);
}

/** The columns of a list's rows, named as `firstOfEachList` reads them; the title only if asked. */
function listColumns(userId: SQL | AnyPgColumn, options: { withTitle: boolean }) {
  const title = options.withTitle ? sql`${tasks.title} as "title", ` : sql``;
  return sql`${tasks.id} as "id", ${tasks.number} as "number", ${title}
    ${tasks.isUrgent} as "isUrgent", ${tasks.desiredDueAt} as "desiredDueAt", ${userId} as "userId"`;
}

/** The open tasks the viewer sees assigned to one of `people` (Abertas), one row per task and person. */
function openAssignedRows(db: Db, actor: Actor, people: string[]): SQL {
  return sql`select ${listColumns(taskAssignees.userId, { withTitle: false })}
    from ${taskAssignees}
    join ${tasks} on ${tasks.id} = ${taskAssignees.taskId}
    where ${inArray(taskAssignees.userId, people)}
      and ${taskIsInStageOf(db, 'open')}
      and ${visibleTasks(db, actor)}`;
}

/**
 * Done tasks the viewer sees assigned to one of `people` and delivered since `deliveredSince`: moved
 * since, or created since and never moved. `entered_stage_at` narrows them first, through
 * `tasks_stage_entered_idx`: a task moved into its stage since then entered it since then, and one
 * created since then too (a task enters its first stage when it is created, an imported one when
 * it closed, never before it was created). Only those few then look up their last move; every done
 * task of a team doing so took most of the overview's time, and testing `created_at` beside it
 * read every done task of the company (the scale report, the company-wide screens).
 */
function deliveredRows(db: Db, actor: Actor, people: string[], deliveredSince: Date): SQL {
  const movedAt = sql`coalesce(${lastMoveOf(db)}, ${tasks.createdAt})`;
  return sql`select ${listColumns(taskAssignees.userId, { withTitle: true })}
    from ${taskAssignees}
    join ${tasks} on ${tasks.id} = ${taskAssignees.taskId}
    where ${inArray(taskAssignees.userId, people)}
      and ${taskIsInStageOf(db, 'done')}
      and ${tasks.enteredStageAt} >= ${deliveredSince}
      and ${movedAt} >= ${deliveredSince}
      and ${visibleTasks(db, actor)}`;
}

/**
 * Each person's task in a `counting` stage that went into its stage last, with when: what they are
 * working on now. Only counting tasks look up their last move, once each: the sort names the
 * selected column, where repeating the expression looked every move up a second time.
 */
async function workingOnByPerson(db: Db, actor: Actor, people: string[]) {
  const movedAt = sql<Date>`coalesce(${lastMoveOf(db)}, ${tasks.createdAt})`
    .mapWith(tasks.createdAt)
    .as('moved_at');
  const rows = await db
    .selectDistinctOn([taskAssignees.userId], {
      number: tasks.number,
      title: tasks.title,
      projectId: tasks.projectId,
      userId: taskAssignees.userId,
      movedAt,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .where(
      and(
        inArray(taskAssignees.userId, people),
        taskIsInStageOf(db, 'counting'),
        visibleTasks(db, actor),
      ),
    )
    .orderBy(taskAssignees.userId, desc(sql.identifier('moved_at')), desc(tasks.number));
  return new Map(rows.map((row) => [row.userId, row]));
}

/** Client and project names of the tasks being worked on, by project id. */
async function projectNames(db: Db, projectIds: string[]) {
  if (projectIds.length === 0) return new Map<string, { project: string; client: string }>();
  const rows = await db
    .select({ id: projects.id, project: projects.name, client: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(inArray(projects.id, projectIds));
  return new Map(rows.map((row) => [row.id, { project: row.project, client: row.client }]));
}

const emptyList: PersonList = { tasks: [], count: 0, lateCount: 0, urgentCount: 0 };

/** Each of `people`'s tasks: what they are on now, their Abertas and their Entregues. */
async function tasksOfPeople(
  db: Db,
  actor: Actor,
  people: string[],
  now: Date,
): Promise<Map<string, OverviewPersonTasksResponse>> {
  const deliveredSince = new Date(now.getTime() - DELIVERED_WINDOW_DAYS * DAY_MS);
  const [assigned, delivered, workingOn] = await Promise.all([
    firstOfEachList(db, { rows: openAssignedRows(db, actor, people), titles: 'lookedUp' }, now),
    // This week's deliveries are read from the table anyway (when each entered its stage).
    firstOfEachList(
      db,
      { rows: deliveredRows(db, actor, people, deliveredSince), titles: 'inRows' },
      now,
    ),
    workingOnByPerson(db, actor, people),
  ]);
  const names = await projectNames(db, [
    ...new Set([...workingOn.values()].flatMap((task) => (task.projectId ? [task.projectId] : []))),
  ]);

  const tasksOf = (userId: string): OverviewPersonTasksResponse => {
    const current = workingOn.get(userId);
    const project = current?.projectId ? names.get(current.projectId) : undefined;
    const assignedList = assigned.get(userId) ?? emptyList;
    const deliveredList = delivered.get(userId) ?? emptyList;
    return {
      userId,
      workingOn: current
        ? {
            number: current.number,
            title: current.title,
            clientName: project?.client ?? null,
            projectName: project?.project ?? null,
            since: current.movedAt.toISOString(),
          }
        : null,
      assigned: assignedList.tasks.map(toOverviewTask),
      assignedCount: assignedList.count,
      lateCount: assignedList.lateCount,
      urgentCount: assignedList.urgentCount,
      delivered: deliveredList.tasks.map(toOverviewTask),
      deliveredCount: deliveredList.count,
    };
  };
  return new Map(people.map((userId) => [userId, tasksOf(userId)]));
}

/** Everyone on the teams' lists, once each (a person can be in several teams), first seen first. */
function everyoneIn(memberRows: { userId: string }[]): string[] {
  return [...new Set(memberRows.map((member) => member.userId))];
}

/** Everyone listed on the overview. */
async function listedPeople(db: Db, actor: Actor): Promise<string[]> {
  const { memberRows } = await teamsWithPeople(db, actor);
  return everyoneIn(memberRows);
}

/** `GET /teams/overview/people`: the teams and their people, without counting anything. */
export async function readTeamOverviewPeople(
  db: Db,
  actor: Actor,
): Promise<TeamOverviewPeopleResponse> {
  const { teamRows, memberRows } = await teamsWithPeople(db, actor);
  return {
    teams: teamRows.map((team) => ({
      id: team.id,
      name: team.name,
      people: memberRows
        .filter((member) => member.teamId === team.id)
        .map(({ userId, name, isManager }) => ({ userId, name, isManager })),
    })),
  };
}

/** `GET /teams/overview/capacity`: each listed person's Capacidade. */
export async function readTeamOverviewCapacity(
  db: Db,
  actor: Actor,
  now: Date,
): Promise<TeamOverviewCapacityResponse> {
  const people = await listedPeople(db, actor);
  if (people.length === 0) return { people: [] };
  const capacities = await overviewCapacities(db, actor, people, now);
  return {
    people: people.map((userId) => ({ userId, availability: capacities.get(userId) ?? null })),
  };
}

/** `GET /teams/overview/tasks`: each listed person's tasks. */
export async function readTeamOverviewTasks(
  db: Db,
  actor: Actor,
  now: Date,
): Promise<TeamOverviewTasksResponse> {
  const people = await listedPeople(db, actor);
  if (people.length === 0) return { people: [] };
  const tasks = await tasksOfPeople(db, actor, people, now);
  return { people: [...tasks.values()] };
}

/** `GET /teams/overview`: the three parts at once. */
export async function readTeamOverview(
  db: Db,
  actor: Actor,
  now: Date,
): Promise<TeamOverviewResponse> {
  const { teamRows, memberRows } = await teamsWithPeople(db, actor);
  const people = everyoneIn(memberRows);
  if (people.length === 0) return { teams: teamRows.map((team) => ({ ...team, people: [] })) };

  const [capacities, tasks] = await Promise.all([
    overviewCapacities(db, actor, people, now),
    tasksOfPeople(db, actor, people, now),
  ]);
  return {
    teams: teamRows.map((team) => ({
      id: team.id,
      name: team.name,
      people: memberRows
        .filter((member) => member.teamId === team.id)
        .map((member) => ({
          name: member.name,
          isManager: member.isManager,
          availability: capacities.get(member.userId) ?? null,
          ...tasks.get(member.userId)!,
        })),
    })),
  };
}
