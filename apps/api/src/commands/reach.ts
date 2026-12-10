// Who a task or a person is to the actor, for the reach of a permission (permission reach spec,
// "What each reach means"): their own, their team's, or someone else's. A reach narrows what the
// actor may *do* among what it already sees; what it sees is decided in `@rr/db`'s visibility
// module only, and asked first.
//
// "Equipe = people": someone is of my team when we share at least one team (`team_members`), and I
// am always of my own team, even in no team at all (an empty team never means "everyone"). A task
// is my own when I created it or am assigned to it; my team's when its creator or one of its
// assignees is of my team. Only people have tasks and teams: for a service token, the importer,
// rules and the system everything is someone else's (their permissions reach everything anyway).
import { taskAssignees, tasks, teamMembers, users, type Db, type Tx } from '@rr/db';
import {
  reachOf,
  type Actor,
  type PermissionHolder,
  type PermissionKey,
  type PermissionTarget,
} from '@rr/shared';
import { and, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm';

type Queryable = Db | Tx;

/** How the thing acted on relates to the actor: its own, its team's or someone else's. */
export type Relation = NonNullable<PermissionTarget['relation']>;

/** A task as the relation needs it: who created it (null for an imported one without a creator). */
export type TaskOwnership = { id: string; createdBy: string | null };

/** The person behind the actor, or null for an actor that is not a person. */
function personOf(actor: Actor): string | null {
  return actor.kind === 'user' ? actor.userId : null;
}

/** Ids compare without case: the database compares them through a case-folding collation. */
function sameId(left: string | null, right: string): boolean {
  return left !== null && left.toUpperCase() === right.toUpperCase();
}

/**
 * The ids of the people of the actor's team, as a subquery: everyone sharing at least one team
 * with it, and the actor itself, also when it is in no team. Empty for an actor that is not a
 * person.
 */
export function teammateIds(db: Queryable, actor: Actor): SQL {
  const userId = personOf(actor);
  if (userId === null) {
    return sql`${db
      .select({ id: users.id })
      .from(users)
      .where(sql`false`)}`;
  }
  const actorTeams = db
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.companyId, actor.companyId), eq(teamMembers.userId, userId)));
  const sharingATeam = db
    .select({ id: teamMembers.userId })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.companyId, actor.companyId), inArray(teamMembers.teamId, actorTeams)),
    );
  const itself = db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.companyId, actor.companyId), eq(users.id, userId)));
  return sql`${sharingATeam.union(itself)}`;
}

/**
 * Whether the holder's answer on `key` depends on whose the target is: the switch is on at
 * "as próprias" or "sua equipe". Off, at "todas" or a switch without those reaches: no.
 */
export function dependsOnRelation(holder: PermissionHolder, key: PermissionKey): boolean {
  const reach = reachOf(holder, key);
  return reach === 'own' || reach === 'team';
}

/** Who each of these tasks is to the actor, by task id, in one query. */
export async function taskRelations(
  db: Queryable,
  actor: Actor,
  taskList: readonly TaskOwnership[],
): Promise<Map<string, Relation>> {
  const relations = new Map<string, Relation>();
  for (const task of taskList) relations.set(task.id, 'other');
  const userId = personOf(actor);
  if (userId === null || taskList.length === 0) return relations;

  const notCreatedByActor: string[] = [];
  for (const task of taskList) {
    if (sameId(task.createdBy, userId)) relations.set(task.id, 'own');
    else notCreatedByActor.push(task.id);
  }
  if (notCreatedByActor.length === 0) return relations;

  const teammates = teammateIds(db, actor);
  const assigneesWhere = (condition: SQL) =>
    exists(
      db
        .select({ taskId: taskAssignees.taskId })
        .from(taskAssignees)
        .where(and(eq(taskAssignees.taskId, tasks.id), condition)),
    );
  const touchesTeam = or(
    inArray(tasks.createdBy, teammates),
    assigneesWhere(inArray(taskAssignees.userId, teammates)),
  );
  const rows = await db
    .select({
      id: tasks.id,
      isAssigned: sql<boolean>`${assigneesWhere(eq(taskAssignees.userId, userId))}`,
      isTeamTask: sql<boolean>`coalesce(${touchesTeam}, false)`,
    })
    .from(tasks)
    .where(inArray(tasks.id, notCreatedByActor));
  for (const row of rows) {
    if (row.isAssigned) relations.set(row.id, 'own');
    else if (row.isTeamTask) relations.set(row.id, 'team');
  }
  return relations;
}

/**
 * `taskRelations`, worked out only when the holder's answer on one of `keys` depends on whose the
 * task is. Otherwise the map is empty: every task reads as someone else's (`relationIn`), which
 * those switches then answer alike. For lists, where most people reach every task.
 */
export async function taskRelationsFor(
  db: Queryable,
  actor: Actor,
  holder: PermissionHolder,
  keys: readonly PermissionKey[],
  taskList: readonly TaskOwnership[],
): Promise<Map<string, Relation>> {
  if (!keys.some((key) => dependsOnRelation(holder, key))) return new Map();
  return taskRelations(db, actor, taskList);
}

/** The task's relation in a map from `taskRelationsFor`: someone else's when not worked out. */
export function relationIn(relations: ReadonlyMap<string, Relation>, taskId: string): Relation {
  return relations.get(taskId) ?? 'other';
}

/** Who the task is to the actor: its own, its team's or someone else's. */
export async function taskRelation(
  db: Queryable,
  actor: Actor,
  task: TaskOwnership,
): Promise<Relation> {
  const relations = await taskRelations(db, actor, [task]);
  return relations.get(task.id) ?? 'other';
}

/** Who each of these people is to the actor, by the id given, in one query. */
export async function personRelations(
  db: Queryable,
  actor: Actor,
  userIds: readonly string[],
): Promise<Map<string, Relation>> {
  const relations = new Map<string, Relation>();
  for (const userId of userIds) relations.set(userId, 'other');
  const actorId = personOf(actor);
  if (actorId === null || userIds.length === 0) return relations;

  const teammates = await db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, [...userIds]), inArray(users.id, teammateIds(db, actor))));
  const teammateKeys = new Set(teammates.map((person) => person.id.toUpperCase()));
  for (const userId of userIds) {
    if (sameId(userId, actorId)) relations.set(userId, 'own');
    else if (teammateKeys.has(userId.toUpperCase())) relations.set(userId, 'team');
  }
  return relations;
}

/** Who the person `userId` is to the actor: itself, of its team, or someone else. */
export async function personRelation(
  db: Queryable,
  actor: Actor,
  userId: string,
): Promise<Relation> {
  const relations = await personRelations(db, actor, [userId]);
  return relations.get(userId) ?? 'other';
}
