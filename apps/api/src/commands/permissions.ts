// Who may do what (spec §23): the one place every command and route asks before it writes.
// A person may do what their permission profile has switched on, as far as each switch reaches
// (`can` in `@rr/shared`). Being a board's admin gives nothing by itself: it is what the reach "os
// que administra" of a board switch asks. The catalogue and the command that checks each key:
// docs/permissions.md.
//
// This is about doing. What an actor can see is decided in the visibility module of `@rr/db`
// only, and is asked first, so a hidden row is a 404; something seen but not allowed is a 403
// that names the missing permission (spec §11), and how far the person reaches when the switch is
// on but the task or person acted on is beyond it (reach.ts says whose it is).
//
// The profile is read from the database on every check, inside the command's transaction, so a
// profile changed a moment ago applies to the very next request, with no logout.
import {
  apiTokens,
  boardAdminIdsAmong,
  isBoardAdmin,
  permissionsOfUser,
  taskAssignees,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  BOARD_ACTION_PERMISSIONS,
  can,
  canSomewhere,
  firstGrantBeyond,
  mayReopenTask,
  reachOf,
  SERVICE_PERMISSIONS,
  type Actor,
  type BoardAction,
  type Grant,
  type PermissionHolder,
  type PermissionKey,
  type PermissionReach,
  type PermissionTarget,
} from '@rr/shared';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  dependsOnRelation,
  personRelation,
  personRelations,
  taskRelation,
  teammateIds,
  type TaskOwnership,
} from './reach.js';

type Queryable = Db | Tx;

const NOTHING: PermissionHolder = { isAdministrator: false, permissions: [], reaches: {} };
const EVERYTHING: PermissionHolder = { isAdministrator: true, permissions: [], reaches: {} };

/** Whether a service actor's token is live and has the `write:all` scope. */
async function serviceCanWrite(db: Queryable, actor: Actor): Promise<boolean> {
  // The `Actor` carries no scopes; the token row is the truth, also right after a revoke.
  const [token] = await db
    .select({ scopes: apiTokens.scopes })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.id, actor.id),
        eq(apiTokens.companyId, actor.companyId),
        eq(apiTokens.kind, 'service'),
        isNull(apiTokens.revokedAt),
      ),
    );
  return token?.scopes.includes('write:all') ?? false;
}

/**
 * What the actor may do: a person, their profile as stored now; a service token with
 * `write:all`, the board, task and list switches (`SERVICE_PERMISSIONS`); the importer, rules
 * and the system, everything.
 */
export async function permissionsOf(db: Queryable, actor: Actor): Promise<PermissionHolder> {
  switch (actor.kind) {
    case 'user': {
      if (actor.userId === null) return NOTHING;
      return (await permissionsOfUser(db, actor.companyId, actor.userId)) ?? NOTHING;
    }
    case 'service':
      return (await serviceCanWrite(db, actor))
        ? { isAdministrator: false, permissions: SERVICE_PERMISSIONS, reaches: {} }
        : NOTHING;
    case 'importer':
    case 'rule':
    case 'system':
      return EVERYTHING;
  }
}

/** Where an action happens, when that changes the answer. */
export type ActionPlace = {
  /** The board the action is on: a reach of "os que administra" asks if the actor is its admin. */
  boardId?: string;
  /** The task acted on: a reach of "as próprias" or "sua equipe" asks whose it is (reach.ts). */
  task?: TaskOwnership;
  /** The person acted on: a reach of "sua equipe" asks whether they share a team (reach.ts). */
  personId?: string;
};

/**
 * The target of the action at `place`, worked out only as far as the holder's answer needs it:
 * whether the actor administers the board, and whose the task or person is.
 */
async function targetAt(
  db: Queryable,
  actor: Actor,
  holder: PermissionHolder,
  permission: PermissionKey,
  place: ActionPlace,
): Promise<PermissionTarget> {
  const target: PermissionTarget = {};
  if (place.boardId !== undefined) {
    target.isBoardAdmin = await isBoardAdmin(db, actor, place.boardId);
  }
  if (!dependsOnRelation(holder, permission)) return target;
  if (place.task !== undefined) target.relation = await taskRelation(db, actor, place.task);
  else if (place.personId !== undefined) {
    target.relation = await personRelation(db, actor, place.personId);
  }
  return target;
}

/** Whether `holder` (the actor's permissions) may take the action `permission` at `place`. */
async function holderCan(
  db: Queryable,
  actor: Actor,
  holder: PermissionHolder,
  permission: PermissionKey,
  place: ActionPlace,
): Promise<boolean> {
  if (can(holder, permission)) return true;
  return can(holder, permission, await targetAt(db, actor, holder, permission, place));
}

/** Whether the actor may take the action `permission`, at `place` when given. */
export async function actorCan(
  db: Queryable,
  actor: Actor,
  permission: PermissionKey,
  place: ActionPlace = {},
): Promise<boolean> {
  return holderCan(db, actor, await permissionsOf(db, actor), permission, place);
}

/**
 * What the actor may do on each of these boards (`allowedBoardActions`), by board id: the board
 * switches of their profile, with "os que administra" only where they are one of its admins. One
 * query for all the boards, so Quadros can ask it for a whole page.
 */
export async function boardActionsOn(
  db: Queryable,
  actor: Actor,
  boardIds: readonly string[],
): Promise<Map<string, BoardAction[]>> {
  const holder = await permissionsOf(db, actor);
  const administered = await boardAdminIdsAmong(db, actor, boardIds);
  return new Map(
    boardIds.map((id) => {
      const target = { isBoardAdmin: administered.has(id) };
      return [id, BOARD_ACTION_PERMISSIONS.filter((key) => can(holder, key, target))];
    }),
  );
}

/**
 * Which of these people the actor may put on or take off a task: Atribuir tarefas at its reach, as
 * every assigning door checks it (`assertMayAssign` in tasks.ts). What the pickers offer, and
 * `canUnassign` of who is already there. A fixed number of queries, whatever the number of people.
 */
export async function assignableAmong(
  db: Queryable,
  actor: Actor,
  userIds: readonly string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const holder = await permissionsOf(db, actor);
  if (!canSomewhere(holder, 'tasks.assign')) return new Set();
  if (!dependsOnRelation(holder, 'tasks.assign')) return new Set(userIds);
  const relations = await personRelations(db, actor, userIds);
  return new Set(
    userIds.filter((id) => can(holder, 'tasks.assign', { relation: relations.get(id) })),
  );
}

/** Whose time the actor reads: only their own (Ver horas off), their team's, or everyone's. */
export type SeenTime = 'own' | 'team' | 'all';

/** How far `time.see_others` reaches for the actor: the one place the time screens ask it. */
export async function seenTimeOf(db: Queryable, actor: Actor): Promise<SeenTime> {
  const reach = reachOf(await permissionsOf(db, actor), 'time.see_others');
  return reach === 'team' || reach === 'all' ? reach : 'own';
}

/**
 * The condition keeping `personColumn` to the people whose time `seen` allows, or nothing to add
 * when it is everyone's. Their team is the people sharing a team with the actor; a bot has none
 * and reads only its own.
 */
export function seenPeople(
  db: Queryable,
  actor: Actor,
  seen: SeenTime,
  personColumn: AnyPgColumn,
): SQL | undefined {
  if (seen === 'all') return undefined;
  if (seen === 'team') return inArray(personColumn, teammateIds(db, actor));
  return eq(personColumn, actor.userId ?? '');
}

/**
 * The 403 for a missing permission, naming it (spec §11). `reach`: the switch is on, but only
 * this far, and the target is beyond it; the screen can then say how far the person reaches.
 */
export function missingPermission(
  permission: PermissionKey,
  reach: PermissionReach | null = null,
): AppError {
  const details = reach === null ? { permission } : { permission, reach };
  return new AppError('forbidden', 403, details, `Missing permission: ${permission}`);
}

/** The 403 for `holder` lacking `permission` here: with its reach when the switch is on. */
function refusal(holder: PermissionHolder, permission: PermissionKey): AppError {
  return missingPermission(permission, reachOf(holder, permission));
}

/**
 * Throws `forbidden` (403, `details.permission`, and `details.reach` when the switch is on but the
 * target is out of its reach) unless `actorCan`. Ask it after the visibility check of whatever
 * the action touches.
 */
export async function assertCan(
  db: Queryable,
  actor: Actor,
  permission: PermissionKey,
  place: ActionPlace = {},
): Promise<void> {
  const holder = await permissionsOf(db, actor);
  if (await holderCan(db, actor, holder, permission, place)) return;
  throw refusal(holder, permission);
}

/**
 * Throws `forbidden` unless the actor has `permission` switched on, at whatever reach: refuses at
 * once someone who may do it nowhere, before each target is checked with its own reach (bulk).
 */
export async function assertCanSomewhere(
  db: Queryable,
  actor: Actor,
  permission: PermissionKey,
): Promise<void> {
  const holder = await permissionsOf(db, actor);
  if (!canSomewhere(holder, permission)) throw missingPermission(permission);
}

/**
 * Whether the actor counts as a company administrator: a person with the Administrador (P.O.)
 * profile, or our own code. For the few rules with no switch of their own (plan, decision 6):
 * choosing a task number, deleting someone else's comment or file, every API token and session,
 * service tokens. Service tokens never are.
 */
export async function isAdministrator(db: Queryable, actor: Actor): Promise<boolean> {
  if (actor.kind === 'service') return false;
  return (await permissionsOf(db, actor)).isAdministrator;
}

/** Whether the actor is the installer's `admin` (users.is_setup_account, initial-admin.ts). */
export async function isSetupAccount(db: Queryable, actor: Actor): Promise<boolean> {
  if (actor.kind !== 'user' || actor.userId === null) return false;
  const holder = await permissionsOfUser(db, actor.companyId, actor.userId);
  return holder?.isSetupAccount ?? false;
}

/** The 403 (`details.reason: 'administrator_only'`) for what only an administrator may do. */
export function administratorOnly(message: string): AppError {
  return new AppError('forbidden', 403, { reason: 'administrator_only' }, message);
}

/**
 * The 403 for giving away `permission` beyond what `holder` has: `administrator_only`, naming the
 * switch, and how far theirs reaches when they have it but not that far.
 */
export function administratorOnlyGrant(
  holder: PermissionHolder,
  permission: PermissionKey,
  message: string,
): AppError {
  const reach = reachOf(holder, permission);
  const details = {
    reason: 'administrator_only',
    permission,
    ...(reach === null ? {} : { reach }),
  };
  return new AppError('forbidden', 403, details, message);
}

/**
 * The ceiling on giving switches away, by editing a profile or by binding someone to one: throws
 * `administrator_only` unless the actor holds every one of `grants` themself, each at least as far
 * as it reaches there. The answer names the first they lack (`details.permission`), with how far
 * theirs reaches (`details.reach`) when they have it but not that far.
 */
export async function assertHoldsGrants(
  db: Queryable,
  actor: Actor,
  grants: readonly Grant[],
  message: string,
): Promise<void> {
  const holder = await permissionsOf(db, actor);
  const beyond = firstGrantBeyond(holder, grants);
  if (beyond === null) return;
  throw administratorOnlyGrant(holder, beyond.key, message);
}

/**
 * Throws `administratorOnly(message)` unless the actor is a company administrator
 * (`isAdministrator`): for the people changes that could otherwise lead to Administrador.
 */
export async function assertAdministrator(
  db: Queryable,
  actor: Actor,
  message: string,
): Promise<void> {
  if (!(await isAdministrator(db, actor))) throw administratorOnly(message);
}

/** A creator/board admin alone is not an assignee; only company administrators bypass assignment. */
export async function assertCanReopenTask(
  db: Queryable,
  actor: Actor,
  taskId: string,
): Promise<void> {
  const holder = await permissionsOf(db, actor);
  if (!can(holder, 'tasks.reopen')) throw missingPermission('tasks.reopen');
  const assigned = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, taskId))
    // Current read after tasks.move locks the task: an assignment removed meanwhile cannot reopen it.
    .for('share');
  if (
    !mayReopenTask(
      holder,
      actor.kind === 'user' ? actor.userId : null,
      assigned.map((person) => person.userId),
    )
  )
    throw new AppError('forbidden', 403, { reason: 'reopen_requires_assignment' });
}
