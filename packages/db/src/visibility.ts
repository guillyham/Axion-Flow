/**
 * Who can see what. Every visibility rule of the system lives in this file and nowhere else;
 * REST, WebSocket and commands all ask here.
 *
 * The policy is provisional: the real rules mirror Runrun.it and are confirmed after the first
 * import (spec §10). To change them, change this file.
 *
 * - Nobody sees anything of another company.
 * - An administrator: everything in the company. Being an administrator is having the built-in
 *   Administrador (P.O.) permission profile, read now (`isAdministratorNow`), never `users.role`
 *   alone: a person moved off Administrador stops being one on their very next request (hardening
 *   2026-12-07). The role still decides between manager, member and guest.
 * - `manager` / `member`: boards they are a member of (`board_members`) or that are open to any of
 *   their teams (`board_teams`: none, one or several per board); the stages and tasks of those
 *   boards; every client and project.
 * - `guest`: only boards they are a member of, with their stages and tasks. No clients or projects.
 * - A project that is not "Visível para todos" (`projects.is_visible_to_everyone` false, Runrun.it's
 *   "Apenas usuários selecionados"): among those who see projects at all, only the people chosen
 *   for it (`project_viewers`), the people in the teams chosen for it (`project_viewer_teams`) and
 *   those who manage projects see it (`seesEveryProject`). Guests still see none.
 *   Decision (project-visibility, 2026-11-29): this hides the project itself (its page, Empresa ›
 *   Projetos, the project pickers, Buscar em tudo), not the work in it. The tasks of a hidden
 *   project stay visible on the boards their reader sees, with the project's name as one of their
 *   fields; the project's link then answers 404. Boards decide who sees tasks, projects do not.
 * - A follower (`task_followers`, any person with a role, guests too) also sees the task they
 *   follow, with what belongs to it (comments, files, time, chain), even on a board they cannot
 *   see. Only the task: its board, stages and other tasks stay hidden. They may comment; editing
 *   the task needs `canEditTask`, which a follower has only once given "pode editar".
 *
 * Editing a task (`canEditTask`): whoever sees its board, and a follower the task's owner gave
 * "pode editar" (`task_followers.can_edit`), who still cannot open the board. The task's owner,
 * who may give and take that (`canGrantTaskEdit`): its creator, its board's admins
 * (`canAdminBoard`), company admins. The permission profile's Editar tarefas (`tasks.edit`, with
 * its reach) is asked on top of this, by the commands.
 * - A deleted task is gone, with its comments, files and chain (spec §28): nobody sees it.
 * - A follow-up of a chain (`task_followups`): whoever sees its main task, or any task created
 *   from that chain.
 * - A comment (`task_comments`): whoever sees its task. A comment copied to the main task of a
 *   chain is a row of the main task, so it follows the main task.
 * - An attachment (`attachments`): whoever sees its task.
 * - A time entry (`time_entries`): whoever sees its task. Seeing someone else's list of entries
 *   is also a permission (`time.see_others`, spec §23), checked where the list is asked for.
 * - A notification: only its recipient, and only while the recipient sees its task. Nobody else,
 *   not even an admin or our own code.
 * - Task types and tags: every user of the company with a role (guests too: they see the tasks
 *   that carry them); service tokens with `read:all`; our own code. Hidden types and archived
 *   tags are still seen: the tasks that carry them show them, only pickers leave them out.
 * - Users and teams: whoever sees the company's clients and projects sees all its users and
 *   teams. A `guest` sees only itself and the teams it is in.
 * - `service` (API service token): everything in the company while the token is not revoked and
 *   has the `read:all` scope; otherwise nothing.
 * - `system`, `importer`, `rule` (our own code): everything in the company.
 * - The error registry (`error_groups`, their occurrences and stacks): only the company's
 *   administrators and our own code. Not service tokens, not other profiles: a stack can show how
 *   the system works inside, so nobody else gets even a list (404).
 * - The activity log (Configurações › Log de atividades, read from `events`): only the company's
 *   administrators, as the error registry. It names everything done to the company, deleted
 *   things too, so nobody else gets even a page (404).
 * - Custom reports (Relatórios › Personalizados, `custom_reports` and their runs): only people
 *   whose profile has `reports.custom` (Administrador by default). Their SQL reads the report
 *   views as the reporting role, company-wide data with no per-person visibility, so nobody else
 *   gets even a list (404). Never service tokens or our own code: nothing but a person runs them.
 *
 * Administering a board (`canAdminBoard`): company admins; managers and members with
 * `board_members.is_admin`; service tokens with `read:all` and `write:all`; our own code.
 * Guests never.
 *
 * Administering what a team opens (`administersEverythingTeamOpens`): a team opens its boards and
 * its chosen projects to its people, so putting somebody in it is deciding who sees them. Besides
 * an Administrador, only who administers every one of those boards (as above) and, when it opens
 * any project, manages projects (`seesEveryProject`: projects have no admins of their own, and
 * those who manage them choose who sees each one) may do it (owner decision, 2026-12-07).
 *
 * Something the actor cannot see must look exactly like something that does not exist:
 * `assertCanSee` throws `not_found` (404), never `forbidden`.
 */
import { AppError, can, type Actor } from '@rr/shared';
import {
  and,
  eq,
  exists,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { queryRows, type Db, type Tx } from './client.js';
import { permissionsOfUser } from './permission-profiles.js';
import {
  apiTokens,
  attachments,
  boardMembers,
  boards,
  boardStages,
  boardTeams,
  clients,
  customReports,
  errorGroups,
  notifications,
  permissionProfileGrants,
  permissionProfiles,
  projects,
  projectViewers,
  projectViewerTeams,
  taskComments,
  taskFollowers,
  taskFollowups,
  tasks,
  teamMembers,
  teams,
  timeEntries,
  users,
  webhooks,
} from './schema/index.js';

/** What the visibility functions know how to check. */
export type VisibleKind =
  | 'board'
  | 'stage'
  | 'task'
  | 'followup'
  | 'comment'
  | 'attachment'
  | 'time_entry'
  | 'notification'
  | 'error_group'
  | 'client'
  | 'project'
  | 'user'
  | 'team';

type Queryable = Db | Tx;

const YES = sql`true`;
const NO = sql`false`;

/** Private profile credentials: only their owner, including for company administrators. */
export function canSeeOwnApiCredentials(
  actor: Actor,
  owner: { id: string; companyId: string },
): boolean {
  return actor.kind === 'user' && actor.userId === owner.id && actor.companyId === owner.companyId;
}

const all = (...conditions: SQL[]): SQL => and(...conditions) ?? YES;
const any = (...conditions: SQL[]): SQL => or(...conditions) ?? NO;

/** The user behind a `user` actor, or null for other kinds and for a user actor without a role. */
function userOf(actor: Actor): { id: string; role: NonNullable<Actor['role']> } | null {
  if (actor.kind !== 'user' || actor.userId === null || actor.role === null) return null;
  return { id: actor.userId, role: actor.role };
}

/**
 * The people of the company whose permission profile is Administrador (P.O.), as a subquery.
 * Built-in profiles never change their role, so this is the profile as it is now.
 */
function administratorIds(db: Queryable, companyId: string) {
  return db
    .select({ id: users.id })
    .from(users)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
    .where(all(eq(users.companyId, companyId), eq(permissionProfiles.builtInRole, 'admin')));
}

/**
 * Whether the person is an administrator now, as a SQL boolean: their profile is Administrador.
 * An uncorrelated EXISTS, so PostgreSQL works it out once per statement, before reading any row.
 */
function isAdministratorNow(db: Queryable, actor: Actor, userId: string): SQL {
  return exists(
    db
      .select({ id: users.id })
      .from(users)
      .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
      .where(
        all(
          eq(users.id, userId),
          eq(users.companyId, actor.companyId),
          eq(permissionProfiles.builtInRole, 'admin'),
        ),
      ),
  );
}

/** True while the service actor's token exists in its company, is not revoked and has every scope. */
function serviceTokenHas(db: Queryable, actor: Actor, scopes: string[]): SQL {
  return exists(
    db
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(
        all(
          eq(apiTokens.id, actor.id),
          eq(apiTokens.companyId, actor.companyId),
          eq(apiTokens.kind, 'service'),
          isNull(apiTokens.revokedAt),
          ...scopes.map((scope) => sql`${apiTokens.scopes} ? ${scope}`),
        ),
      ),
  );
}

/**
 * Whether the actor is not limited to particular boards: it sees (or, with `admin`, administers)
 * everything in its company.
 */
function companyWide(db: Queryable, actor: Actor, need: 'see' | 'admin'): SQL {
  switch (actor.kind) {
    case 'user': {
      const user = userOf(actor);
      return user === null ? NO : isAdministratorNow(db, actor, user.id);
    }
    case 'service':
      return serviceTokenHas(db, actor, need === 'see' ? ['read:all'] : ['read:all', 'write:all']);
    case 'importer':
    case 'rule':
    case 'system':
      return YES;
  }
}

/** Boards the user has a `board_members` row on. */
function boardsOfMember(db: Queryable, actor: Actor, userId: string, opts?: { admin: true }) {
  return db
    .select({ id: boardMembers.boardId })
    .from(boardMembers)
    .where(
      all(
        eq(boardMembers.userId, userId),
        eq(boardMembers.companyId, actor.companyId),
        ...(opts?.admin ? [eq(boardMembers.isAdmin, true)] : []),
      ),
    );
}

/** Teams the user is in. */
function teamsOfUser(db: Queryable, actor: Actor, userId: string) {
  return db
    .select({ id: teamMembers.teamId })
    .from(teamMembers)
    .where(all(eq(teamMembers.userId, userId), eq(teamMembers.companyId, actor.companyId)));
}

/** Boards open to any of the teams the user is in. */
function boardsOfTeamsOfUser(db: Queryable, actor: Actor, userId: string) {
  return db
    .select({ id: boardTeams.boardId })
    .from(boardTeams)
    .where(
      all(
        eq(boardTeams.companyId, actor.companyId),
        inArray(boardTeams.teamId, teamsOfUser(db, actor, userId)),
      ),
    );
}

/** WHERE condition on `boards`: the rows the actor can see. */
function boardScope(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  const access: SQL[] = [companyWide(db, actor, 'see')];
  if (user) {
    access.push(inArray(boards.id, boardsOfMember(db, actor, user.id)));
    if (user.role !== 'guest') {
      access.push(inArray(boards.id, boardsOfTeamsOfUser(db, actor, user.id)));
    }
  }
  return all(eq(boards.companyId, actor.companyId), any(...access));
}

/** Whether the actor sees the company's clients and projects at all, as a SQL boolean. */
function clientsAndProjectsScope(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user) return user.role === 'guest' ? NO : YES;
  return companyWide(db, actor, 'see');
}

/**
 * Ids of the boards the actor can see, as a subquery:
 *
 *     db.select().from(boards).where(inArray(boards.id, visibleBoardIds(db, actor)))
 */
export function visibleBoardIds(db: Queryable, actor: Actor): SQL {
  return sql`${db.select({ id: boards.id }).from(boards).where(boardScope(db, actor))}`;
}

/** Ids of the stages the actor can see (the stages of the boards it sees), as a subquery. */
export function visibleStageIds(db: Queryable, actor: Actor): SQL {
  const scope = all(
    eq(boardStages.companyId, actor.companyId),
    inArray(boardStages.boardId, visibleBoardIds(db, actor)),
  );
  return sql`${db.select({ id: boardStages.id }).from(boardStages).where(scope)}`;
}

/** Ids of the tasks this person follows, as a subquery (through `task_followers_user_id_idx`). */
function tasksFollowedBy(db: Queryable, userId: string) {
  return db
    .select({ taskId: taskFollowers.taskId })
    .from(taskFollowers)
    .where(eq(taskFollowers.userId, userId));
}

/**
 * `column = any(array(subquery))`: the subquery runs once, and PostgreSQL can look its values up
 * in an index on `column` (a bitmap scan when two of them are OR-ed). As `column IN (subquery)` it
 * hashed the column of every row through the rr_ci ICU collation instead: filtering the 36,000
 * tasks a member sees out of 80,000 took 745 ms that way and 120 ms this way
 * (docs/reports/2026-12-03-scale-simulation.md, F).
 */
function isAnyOf(column: AnyPgColumn, subquery: SQL | SQLWrapper): SQL {
  return sql`${column} = any(array(${subquery}))`;
}

/** WHERE condition on `tasks`: the tasks on the boards the actor sees, followed or not. */
function tasksOnVisibleBoards(db: Queryable, actor: Actor): SQL {
  return all(
    eq(tasks.companyId, actor.companyId),
    isAnyOf(tasks.boardId, visibleBoardIds(db, actor)),
  );
}

/**
 * Whether the actor is a person whose role says administrator, who should see every task of its
 * company: an administrator sees every board (companyWide), and so every task on them. Only a
 * hint for how to write the query: the role is kept equal to the profile (an `admin` role exactly
 * on the Administrador profile, commands/permission-profiles.ts `bindToProfile`), and
 * `visibleTasks` still asks the profile. A service token with `read:all` sees every task too,
 * but only while the token holds, which is a condition, not this fact.
 */
export function seesEveryTask(actor: Actor): boolean {
  return userOf(actor)?.role === 'admin';
}

/**
 * WHERE condition on `tasks`: the rows the actor can see (the tasks on the boards it sees, and
 * those it follows), for a query that reads `tasks` itself:
 *
 *     db.select().from(tasks).where(and(visibleTasks(db, actor), eq(tasks.stageId, stageId)))
 *
 * Prefer it to `inArray(tasks.id, visibleTaskIds(...))` there: PostgreSQL then reads only the board or
 * stage asked for, through its index, where the subquery made it read every task of the company
 * first (a board of Sprint 161 read all of the company's tasks for each page). Both lists as arrays
 * also let text search start from the followed tasks by primary key, which is all a person who only
 * follows tasks can see: otherwise PostgreSQL read the description of every task of the company to
 * find their dozen (0.5 s with 80,000 tasks, 1.3 s with 800,000; the scale report's H).
 */
export function visibleTasks(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user === null) return tasksOnVisibleBoards(db, actor);
  // Said as the board and follower lists, PostgreSQL guessed an administrator's tasks at a few
  // thousand of 80,000 and planned the company-wide screens for few rows (the scale report, the
  // company-wide screens). The profile check has no column in it, so PostgreSQL runs it once, as
  // a gate, and still plans for every task of the company. A role left at admin on a profile that
  // is not Administrador (a row changed by hand) fails closed: no tasks.
  if (seesEveryTask(actor)) {
    return all(eq(tasks.companyId, actor.companyId), isAdministratorNow(db, actor, user.id));
  }
  return all(
    eq(tasks.companyId, actor.companyId),
    any(
      isAnyOf(tasks.boardId, visibleBoardIds(db, actor)),
      isAnyOf(tasks.id, tasksFollowedBy(db, user.id)),
    ),
  );
}

/**
 * `visibleTasks` for a query that checks the company's tasks one by one, as a whole-company list
 * read from an index does (Empresa › Tarefas, its filter choices). The same rule; only the lists
 * of boards and followed tasks are written as `IN (subquery)`, which PostgreSQL turns into hashed
 * sets, instead of `= any(array(...))`, which it searches from end to end for every task the board
 * check lets through. Searched that way, the 300 tasks a person follows cost 0.44 s against the
 * company's 61,000 tasks, and the cost grows with every task they follow
 * (docs/reports/2026-12-10-tasks-list-load.md).
 * `visibleTasks` keeps the arrays because PostgreSQL can look their values up in an index, which a
 * board's own lists and the person's lists need.
 */
export function visibleTasksForScans(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user === null || seesEveryTask(actor)) return visibleTasks(db, actor);
  return all(
    eq(tasks.companyId, actor.companyId),
    any(
      inArray(tasks.boardId, visibleBoardIds(db, actor)),
      inArray(tasks.id, tasksFollowedBy(db, user.id)),
    ),
  );
}

/**
 * `visibleTasks` for the tasks of one board. The same rule, written so the board's own
 * visibility is checked once (an uncorrelated EXISTS) instead of once per task: on a board the
 * actor sees, every task passes without a per-row lookup. Per-row checks on a 60000-task board
 * cost more than the counting itself (measured when ids still compared through ICU rr_ci).
 */
export function visibleTasksOfBoard(db: Queryable, actor: Actor, boardId: string): SQL {
  const boardIsVisible = exists(
    db
      .select({ id: boards.id })
      .from(boards)
      .where(all(eq(boards.id, boardId), boardScope(db, actor))),
  );
  const user = userOf(actor);
  const followed = user === null ? undefined : inArray(tasks.id, tasksFollowedBy(db, user.id));
  return all(
    eq(tasks.companyId, actor.companyId),
    eq(tasks.boardId, boardId),
    followed === undefined ? boardIsVisible : any(boardIsVisible, followed),
  );
}

/** Ids of the tasks the actor can see (on the boards it sees, or followed), as a subquery. */
export function visibleTaskIds(db: Queryable, actor: Actor): SQL {
  return sql`${db.select({ id: tasks.id }).from(tasks).where(visibleTasks(db, actor))}`;
}

/**
 * WHERE condition on a table with a `task_id`: its task is one the actor sees, checked row by row
 * through the task's primary key. It is a scalar subquery on purpose: PostgreSQL turns
 * `task_id IN (visible task ids)`, and even a correlated EXISTS, into a join against every task the
 * actor sees (8,400 tasks read for a page of 30 notifications), where a scalar subquery stays a
 * per-row check whose board and follower lists are built once.
 */
function ofVisibleTask(db: Queryable, actor: Actor, taskId: AnyPgColumn): SQL {
  const visibleTask = db
    .select({ isVisible: sql`true` })
    .from(tasks)
    .where(all(eq(tasks.id, taskId), visibleTasks(db, actor)));
  return sql`coalesce((${visibleTask}), false)`;
}

/**
 * Ids of the chain follow-ups the actor can see: those of a main task it sees, or of a chain one
 * of whose created tasks it sees. As a subquery.
 */
export function visibleFollowupIds(db: Queryable, actor: Actor): SQL {
  const chainTasks = db
    .select({ mainTaskId: tasks.mainTaskId })
    .from(tasks)
    .where(inArray(tasks.id, visibleTaskIds(db, actor)));
  const scope = all(
    eq(taskFollowups.companyId, actor.companyId),
    any(
      inArray(taskFollowups.taskId, visibleTaskIds(db, actor)),
      inArray(taskFollowups.taskId, chainTasks),
    ),
  );
  return sql`${db.select({ id: taskFollowups.id }).from(taskFollowups).where(scope)}`;
}

/** Ids of the comments the actor can see (those of a task it sees), as a subquery. */
export function visibleCommentIds(db: Queryable, actor: Actor): SQL {
  const scope = all(
    eq(taskComments.companyId, actor.companyId),
    ofVisibleTask(db, actor, taskComments.taskId),
  );
  return sql`${db.select({ id: taskComments.id }).from(taskComments).where(scope)}`;
}

/** Ids of the attachments the actor can see (those of a task it sees), as a subquery. */
export function visibleAttachmentIds(db: Queryable, actor: Actor): SQL {
  const scope = all(
    eq(attachments.companyId, actor.companyId),
    ofVisibleTask(db, actor, attachments.taskId),
  );
  return sql`${db.select({ id: attachments.id }).from(attachments).where(scope)}`;
}

/** Ids of the time entries the actor can see (those of a task it sees), as a subquery. */
export function visibleTimeEntryIds(db: Queryable, actor: Actor): SQL {
  const scope = all(
    eq(timeEntries.companyId, actor.companyId),
    ofVisibleTask(db, actor, timeEntries.taskId),
  );
  return sql`${db.select({ id: timeEntries.id }).from(timeEntries).where(scope)}`;
}

/**
 * WHERE condition on `notifications`: the actor's own notifications whose task it still sees. Only
 * a person has notifications; any other actor gets none. The task is checked per notification
 * (`ofVisibleTask`), so a page of 30 checks 30 tasks: the earlier
 * `task_id IN (visible task ids)` built every task the person sees first, 650 ms for a member of a
 * company of 80,000 tasks (docs/reports/2026-12-03-scale-simulation.md).
 */
export function visibleNotifications(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user === null) return NO;
  return all(
    eq(notifications.companyId, actor.companyId),
    eq(notifications.userId, user.id),
    ofVisibleTask(db, actor, notifications.taskId),
  );
}

/** Ids of the notifications of `visibleNotifications`, as a subquery. */
export function visibleNotificationIds(db: Queryable, actor: Actor): SQL {
  const scope = visibleNotifications(db, actor);
  return sql`${db.select({ id: notifications.id }).from(notifications).where(scope)}`;
}

export function visibleClientIds(db: Queryable, actor: Actor): SQL {
  const scope = all(eq(clients.companyId, actor.companyId), clientsAndProjectsScope(db, actor));
  return sql`${db.select({ id: clients.id }).from(clients).where(scope)}`;
}

/**
 * Whether the actor sees every project, those for chosen people included, as a SQL boolean: those
 * who manage projects. For a person, that is the same switch the project's Configurações tab and
 * the project commands ask for (`lists.clients_and_projects`, spec §23), or the Administrador
 * profile, which has every switch; read from the profile now, so a change applies at once. For
 * other actors, whoever sees the whole company.
 */
function seesEveryProject(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user === null) return companyWide(db, actor, 'see');
  if (user.role === 'guest') return NO;
  const managesProjects = db
    .select({ id: users.id })
    .from(users)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
    .where(
      all(
        eq(users.id, user.id),
        eq(users.companyId, actor.companyId),
        any(
          eq(permissionProfiles.builtInRole, 'admin'),
          exists(
            db
              .select({ key: permissionProfileGrants.permissionKey })
              .from(permissionProfileGrants)
              .where(
                all(
                  eq(permissionProfileGrants.profileId, permissionProfiles.id),
                  eq(permissionProfileGrants.permissionKey, 'lists.clients_and_projects'),
                ),
              ),
          ),
        ),
      ),
    );
  return exists(managesProjects);
}

/** WHERE condition on `projects`: those the person was chosen for, alone or through a team. */
function projectsChosenFor(db: Queryable, actor: Actor, userId: string): SQL {
  const chosenPeople = db
    .select({ id: projectViewers.projectId })
    .from(projectViewers)
    .where(all(eq(projectViewers.userId, userId), eq(projectViewers.companyId, actor.companyId)));
  const chosenTeams = db
    .select({ id: projectViewerTeams.projectId })
    .from(projectViewerTeams)
    .where(
      all(
        eq(projectViewerTeams.companyId, actor.companyId),
        inArray(projectViewerTeams.teamId, teamsOfUser(db, actor, userId)),
      ),
    );
  return any(inArray(projects.id, chosenPeople), inArray(projects.id, chosenTeams));
}

/** WHERE condition on `projects`: the rows the actor can see (see the top of this file). */
function projectScope(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  const access: SQL[] = [eq(projects.isVisibleToEveryone, true), seesEveryProject(db, actor)];
  if (user) access.push(projectsChosenFor(db, actor, user.id));
  return all(
    eq(projects.companyId, actor.companyId),
    clientsAndProjectsScope(db, actor),
    any(...access),
  );
}

/** Ids of the projects the actor can see, as a subquery. */
export function visibleProjectIds(db: Queryable, actor: Actor): SQL {
  return sql`${db.select({ id: projects.id }).from(projects).where(projectScope(db, actor))}`;
}

/** Ids of the users the actor can see, as a subquery. A guest sees only itself. */
export function visibleUserIds(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  const access =
    user?.role === 'guest' ? eq(users.id, user.id) : clientsAndProjectsScope(db, actor);
  const scope = all(eq(users.companyId, actor.companyId), access);
  return sql`${db.select({ id: users.id }).from(users).where(scope)}`;
}

/** Ids of the teams the actor can see, as a subquery. A guest sees only the teams it is in. */
export function visibleTeamIds(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  const access =
    user?.role === 'guest'
      ? inArray(teams.id, teamsOfUser(db, actor, user.id))
      : clientsAndProjectsScope(db, actor);
  const scope = all(eq(teams.companyId, actor.companyId), access);
  return sql`${db.select({ id: teams.id }).from(teams).where(scope)}`;
}

/**
 * Company administrators and the system, as a SQL boolean: for what shows how the system works
 * inside (the error registry) or holds its secrets (the e-mail gateway, backups). No switch gives
 * it.
 */
function adminOnlyScope(db: Queryable, actor: Actor): SQL {
  if (actor.kind === 'user') {
    const user = userOf(actor);
    return user === null ? NO : isAdministratorNow(db, actor, user.id);
  }
  if (actor.kind === 'service') return NO;
  return YES;
}

/** Whether the actor reaches the error registry at all, as a SQL boolean (see the top). */
function errorRegistryScope(db: Queryable, actor: Actor): SQL {
  return adminOnlyScope(db, actor);
}

/** Ids of the error groups the actor can see: those of its company, for administrators only. */
export function visibleErrorGroupIds(db: Queryable, actor: Actor): SQL {
  const scope = all(eq(errorGroups.companyId, actor.companyId), errorRegistryScope(db, actor));
  return sql`${db.select({ id: errorGroups.id }).from(errorGroups).where(scope)}`;
}

/** Whether the actor may open the error registry (Configurações › Erros). When not: 404. */
export function canSeeErrorRegistry(db: Queryable, actor: Actor): Promise<boolean> {
  return isTrue(db, errorRegistryScope(db, actor));
}

/**
 * Whether the actor may see and change the company's e-mail gateway (Configurações › E-mail):
 * administrators only, since it holds the SMTP login. When not: 404.
 */
export function canManageEmailSettings(db: Queryable, actor: Actor): Promise<boolean> {
  return isTrue(db, adminOnlyScope(db, actor));
}

/**
 * Whether the actor may see and change Configurações › Backup, download a backup or delete one:
 * administrators only, with no switch to give it, since a backup is the whole company's data and
 * its destinations hold secrets. When not: 404.
 */
export function canManageBackups(db: Queryable, actor: Actor): Promise<boolean> {
  return isTrue(db, adminOnlyScope(db, actor));
}

/**
 * Whether the actor may read Configurações › Log de atividades: administrators only, like the
 * error registry, since it names everything done to the company, deleted things included. Not
 * service tokens. When not: 404.
 */
export function canSeeActivityLog(db: Queryable, actor: Actor): Promise<boolean> {
  return isTrue(db, adminOnlyScope(db, actor));
}

function visibleIds(kind: VisibleKind, db: Queryable, actor: Actor): SQL {
  switch (kind) {
    case 'board':
      return visibleBoardIds(db, actor);
    case 'stage':
      return visibleStageIds(db, actor);
    case 'task':
      return visibleTaskIds(db, actor);
    case 'followup':
      return visibleFollowupIds(db, actor);
    case 'comment':
      return visibleCommentIds(db, actor);
    case 'attachment':
      return visibleAttachmentIds(db, actor);
    case 'time_entry':
      return visibleTimeEntryIds(db, actor);
    case 'notification':
      return visibleNotificationIds(db, actor);
    case 'error_group':
      return visibleErrorGroupIds(db, actor);
    case 'client':
      return visibleClientIds(db, actor);
    case 'project':
      return visibleProjectIds(db, actor);
    case 'user':
      return visibleUserIds(db, actor);
    case 'team':
      return visibleTeamIds(db, actor);
  }
}

/**
 * Whether `id` is one of the ids the subquery gives, as a SQL boolean. Written as EXISTS with the
 * id as a condition, which PostgreSQL pushes down into the subquery: one primary-key lookup, then
 * the visibility rule for that one row. `id in (subquery)` in a select without FROM built the whole
 * set first: 249 ms for one task in a company of 80,000 tasks, against 1 ms this way, and a task
 * screen checks a dozen times (docs/reports/2026-12-03-scale-simulation.md).
 */
function isAmong(id: string, ids: SQL | { getSQL(): SQL }): SQL {
  return sql`exists (select 1 from ${ids} as among(id) where among.id = ${id})`;
}

async function isTrue(db: Queryable, condition: SQL): Promise<boolean> {
  const rows = await queryRows<{ ok: number | string | null }>(db, sql`select ${condition} as ok`);
  return Number(rows[0]?.ok) === 1;
}

/** Whether the row exists and the actor can see it. Unknown ids are simply false. */
export function canSee(
  kind: VisibleKind,
  db: Queryable,
  actor: Actor,
  id: string,
): Promise<boolean> {
  return isTrue(db, isAmong(id, visibleIds(kind, db, actor)));
}

export function canSeeBoard(db: Queryable, actor: Actor, boardId: string): Promise<boolean> {
  return canSee('board', db, actor, boardId);
}

export function canSeeTask(db: Queryable, actor: Actor, taskId: string): Promise<boolean> {
  return canSee('task', db, actor, taskId);
}

/**
 * Whether the actor sees the task's board, not only the task: false for someone who sees the task
 * only because they follow it, and for a task it does not see at all. Everything on a task but
 * reading it and commenting needs this (editing, moving, assigning, files, time).
 */
export function canSeeBoardOfTask(db: Queryable, actor: Actor, taskId: string): Promise<boolean> {
  const onVisibleBoards = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(tasksOnVisibleBoards(db, actor));
  return isTrue(db, isAmong(taskId, onVisibleBoards));
}

/**
 * Ids of the tasks the actor may edit, as a subquery (spec: Seguidores › pode editar): those on the
 * boards it sees, and those it follows with `can_edit`. The commands also ask the permission
 * profile (`tasks.edit`, with its reach); this is only where.
 */
export function editableTaskIds(db: Queryable, actor: Actor): SQL {
  const onVisibleBoards = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(tasksOnVisibleBoards(db, actor));
  const user = userOf(actor);
  if (user === null) return sql`${onVisibleBoards}`;
  const grantedFollows = db
    .select({ id: taskFollowers.taskId })
    .from(taskFollowers)
    .innerJoin(tasks, eq(tasks.id, taskFollowers.taskId))
    .where(
      all(
        eq(taskFollowers.userId, user.id),
        eq(taskFollowers.canEdit, true),
        eq(tasks.companyId, actor.companyId),
      ),
    );
  return sql`${onVisibleBoards.union(grantedFollows)}`;
}

/**
 * The same rule as `editableTaskIds`, as a condition on the `tasks` row itself. Use it to check a
 * handful of tasks: `id IN (editableTaskIds)` makes PostgreSQL build the whole set first (every
 * task of every visible board, 60000 rows in the load test) to keep a page of 30.
 */
export function editableTasks(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  if (user === null) return tasksOnVisibleBoards(db, actor);
  const grantedFollows = db
    .select({ id: taskFollowers.taskId })
    .from(taskFollowers)
    .where(all(eq(taskFollowers.userId, user.id), eq(taskFollowers.canEdit, true)));
  return all(
    eq(tasks.companyId, actor.companyId),
    any(tasksOnVisibleBoards(db, actor), inArray(tasks.id, grantedFollows)),
  );
}

/** Whether the actor may edit the task (`editableTaskIds`); false for a task it does not see. */
export function canEditTask(db: Queryable, actor: Actor, taskId: string): Promise<boolean> {
  return isTrue(db, isAmong(taskId, editableTaskIds(db, actor)));
}

/**
 * Whether the actor may give a follower of the task "pode editar", or take it back: the task's
 * creator, its board's admins and company admins (`canAdminBoard`), all of whom must see the
 * task's board. A creator who lost the board and only follows the task may not: following is
 * reading, and the grant would let them edit a board they were taken off.
 */
export async function canGrantTaskEdit(
  db: Queryable,
  actor: Actor,
  taskId: string,
): Promise<boolean> {
  if (!(await canSeeBoardOfTask(db, actor, taskId))) return false;
  const [task] = await db
    .select({ boardId: tasks.boardId, createdBy: tasks.createdBy })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) return false;
  const user = userOf(actor);
  const isCreator =
    user !== null &&
    task.createdBy !== null &&
    task.createdBy.toUpperCase() === user.id.toUpperCase();
  if (isCreator) return true;
  return canAdminBoard(db, actor, task.boardId);
}

/** Whether the actor may list the company's task types. When it may not: answer with 404. */
export function canSeeTaskTypes(db: Queryable, actor: Actor): Promise<boolean> {
  if (actor.kind === 'user') return Promise.resolve(userOf(actor) !== null);
  return isTrue(db, companyWide(db, actor, 'see'));
}

/** Whether the actor may list the company's tags: the same people as for task types. */
export function canSeeTags(db: Queryable, actor: Actor): Promise<boolean> {
  return canSeeTaskTypes(db, actor);
}

/** Whether the actor may list the company's justification reasons: as for task types. */
export function canSeeJustificationReasons(db: Queryable, actor: Actor): Promise<boolean> {
  return canSeeTaskTypes(db, actor);
}

/**
 * Whether the actor may also list the archived reasons: whoever keeps the list, so people whose
 * profile has `lists.justification_reasons`, service tokens that may write it, our own code.
 */
export async function canSeeArchivedJustificationReasons(
  db: Queryable,
  actor: Actor,
): Promise<boolean> {
  const user = userOf(actor);
  if (actor.kind !== 'user') return isTrue(db, companyWide(db, actor, 'admin'));
  if (!user) return false;
  const holder = await permissionsOfUser(db, actor.companyId, user.id);
  return holder !== null && can(holder, 'lists.justification_reasons');
}

/**
 * Whether the actor may see the company's permission profiles and who is bound to each (spec
 * §23): people whose profile manages profiles or binds them to people; service tokens with
 * `read:all`; our own code. Everyone else gets a 404, and sees only their own profile (`/auth/me`).
 */
export async function canSeePermissionProfiles(db: Queryable, actor: Actor): Promise<boolean> {
  const user = userOf(actor);
  if (actor.kind !== 'user') return isTrue(db, companyWide(db, actor, 'see'));
  if (!user) return false;
  const holder = await permissionsOfUser(db, actor.companyId, user.id);
  if (!holder) return false;
  return can(holder, 'people.manage_profiles') || can(holder, 'people.bind_profiles');
}

/** Integration configuration is a company-level surface granted by its dedicated profile switch. */
export async function canSeeIntegrationSettings(
  db: Queryable,
  actor: Actor,
  key: 'integrations.api_tokens' | 'integrations.webhooks',
): Promise<boolean> {
  const user = userOf(actor);
  if (actor.kind !== 'user') return actor.kind === 'system' || actor.kind === 'rule';
  if (!user) return false;
  const holder = await permissionsOfUser(db, actor.companyId, user.id);
  return holder !== null && can(holder, key);
}

export async function canSeeIntegrationBot(
  db: Queryable,
  actor: Actor,
  id: string,
): Promise<boolean> {
  if (!(await canSeeIntegrationSettings(db, actor, 'integrations.api_tokens'))) return false;
  const [bot] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), eq(users.companyId, actor.companyId), eq(users.isBot, true)));
  return bot !== undefined;
}

export async function canSeeWebhook(db: Queryable, actor: Actor, id: string): Promise<boolean> {
  if (!(await canSeeIntegrationSettings(db, actor, 'integrations.webhooks'))) return false;
  const [hook] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.companyId, actor.companyId)));
  return hook !== undefined;
}

/** Whether the actor may open Relatórios › Personalizados at all (see the top). When not: 404. */
export async function canSeeCustomReports(db: Queryable, actor: Actor): Promise<boolean> {
  const user = userOf(actor);
  if (actor.kind !== 'user' || !user) return false;
  const holder = await permissionsOfUser(db, actor.companyId, user.id);
  return holder !== null && can(holder, 'reports.custom');
}

/** Whether the saved custom report exists in the actor's company and the actor may see it. */
export async function canSeeCustomReport(
  db: Queryable,
  actor: Actor,
  id: string,
): Promise<boolean> {
  if (!(await canSeeCustomReports(db, actor))) return false;
  const [report] = await db
    .select({ id: customReports.id })
    .from(customReports)
    .where(and(eq(customReports.id, id), eq(customReports.companyId, actor.companyId)));
  return report !== undefined;
}

/** Deleted task tombstones disclose no snapshot; current access to its former board is required. */
export async function canSeeDeletedTaskNotice(
  db: Queryable,
  actor: Actor,
  companyId: string,
  formerBoardId: string | undefined,
): Promise<boolean> {
  return (
    actor.companyId === companyId &&
    formerBoardId !== undefined &&
    canSeeBoard(db, actor, formerBoardId)
  );
}

/**
 * Whether a person of the company would see the board, by the same rules as when they ask
 * themselves (for example, to be assigned to its tasks). Unknown users, users of another company
 * and users without a role see nothing. Whether the person is active is not looked at here.
 */
export async function userCanSeeBoard(
  db: Queryable,
  companyId: string,
  userId: string,
  boardId: string,
): Promise<boolean> {
  const [user] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, companyId)));
  if (!user) return false;
  const actor: Actor = { kind: 'user', id: user.id, companyId, userId: user.id, role: user.role };
  return canSeeBoard(db, actor, boardId);
}

/**
 * The active people of the company who see the board, by the user rules at the top of this file:
 * the company's administrators (`administratorIds`), the people on its list (`board_members`),
 * and the managers and members of any team it is open to (`board_teams`). The people a task on it
 * may be assigned to: the assignee pickers list them (`GET /boards/:id/people`) and the server
 * checks against them, so the two never disagree. A board of another company, or none, has nobody.
 */
export async function activePeopleWhoSeeBoard(
  db: Queryable,
  companyId: string,
  boardId: string,
): Promise<string[]> {
  const [board] = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(eq(boards.id, boardId), eq(boards.companyId, companyId)));
  if (!board) return [];
  const onItsList = db
    .select({ id: boardMembers.userId })
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, board.id), eq(boardMembers.companyId, companyId)));
  const inItsTeams = db
    .select({ id: teamMembers.userId })
    .from(teamMembers)
    .innerJoin(boardTeams, eq(boardTeams.teamId, teamMembers.teamId))
    .where(
      and(
        eq(boardTeams.boardId, board.id),
        eq(boardTeams.companyId, companyId),
        eq(teamMembers.companyId, companyId),
      ),
    );
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
        or(
          inArray(users.id, administratorIds(db, companyId)),
          inArray(users.id, onItsList),
          and(inArray(users.role, ['manager', 'member']), inArray(users.id, inItsTeams)),
        ),
      ),
    )
    .orderBy(users.name, users.id);
  return rows.map((row) => row.id);
}

/**
 * Whether a person of the company would see the task, by the same rules as when they ask
 * themselves (for example, to be @ mentioned in its comments). Unknown users, users of another
 * company and users without a role see nothing. Whether the person is active is not looked at.
 */
export async function userCanSeeTask(
  db: Queryable,
  companyId: string,
  userId: string,
  taskId: string,
): Promise<boolean> {
  const [user] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, companyId)));
  if (!user) return false;
  const actor: Actor = { kind: 'user', id: user.id, companyId, userId: user.id, role: user.role };
  return canSeeTask(db, actor, taskId);
}

/**
 * The people among many actors, as the rows of one statement: `candidate(user_id, role, position)`,
 * the id and role as each actor says (the role on the actor decides guests, as in `userOf`; being
 * an administrator is read from the profile), and the actor's place in the list to find it again.
 * Sent as two array parameters, whatever the count.
 */
function candidatesFrom(people: { id: string; role: string }[]): SQL {
  const ids = people.map((person) => person.id);
  const roles = people.map((person) => person.role);
  return sql`unnest(${sql.param(ids)}::char(26)[], ${sql.param(roles)}::text[])
    with ordinality as candidate(user_id, role, position)`;
}

/**
 * Whether the candidate person sees the board `boardId` (an id, or a scalar subquery giving
 * one): `boardScope`'s rule for a user, written for one board and many people. A company
 * administrator (by their profile now, as `isAdministratorNow`);
 * someone on the board's list (`board_members`); a manager or member of a team it is open to
 * (`board_teams`), never a guest. Kept beside `boardScope` and checked against it, actor by
 * actor, in visibility.test.ts ('many actors at once').
 *
 * The board's lists are uncorrelated subqueries on purpose: PostgreSQL reads each once and
 * hashes it. Correlated with the candidate, under the OR, they were planned as hashes of every
 * membership of the company, rebuilt per event (260 ms per event on the medium simulation data).
 */
function candidateSeesBoard(companyId: string, boardId: string | SQL): SQL {
  return sql`exists (
      select 1 from ${boards}
      where ${boards.id} = ${boardId} and ${boards.companyId} = ${companyId}
    ) and (
      candidate.user_id in (
        select ${users.id} from ${users}
        inner join ${permissionProfiles} on ${permissionProfiles.id} = ${users.profileId}
        where ${users.companyId} = ${companyId} and ${permissionProfiles.builtInRole} = 'admin'
      )
      or candidate.user_id in (
        select ${boardMembers.userId} from ${boardMembers}
        where ${boardMembers.boardId} = ${boardId} and ${boardMembers.companyId} = ${companyId}
      )
      or (candidate.role <> 'guest' and candidate.user_id in (
        select ${teamMembers.userId} from ${boardTeams}
        inner join ${teamMembers} on ${teamMembers.teamId} = ${boardTeams.teamId}
        where ${boardTeams.boardId} = ${boardId}
          and ${boardTeams.companyId} = ${companyId}
          and ${teamMembers.companyId} = ${companyId}
      ))
    )`;
}

/**
 * Which of `actors` pass a check, asking for all the people among them in one statement and for
 * the others (service tokens, our own code, a user actor without a role) one at a time. Asking
 * person by person cost the live relay 850 ms per event with 305 people connected
 * (docs/reports/2026-12-03-scale-simulation.md, E).
 */
async function actorsWho(
  db: Queryable,
  actors: Actor[],
  peopleWho: (companyId: string) => SQL,
  oneActorCheck: (actor: Actor) => Promise<boolean>,
): Promise<Set<Actor>> {
  const allowed = new Set<Actor>();
  const peopleByCompany = new Map<string, { actor: Actor; id: string; role: string }[]>();
  for (const actor of actors) {
    const user = userOf(actor);
    if (user === null) {
      if (await oneActorCheck(actor)) allowed.add(actor);
      continue;
    }
    const people = peopleByCompany.get(actor.companyId) ?? [];
    people.push({ actor, ...user });
    peopleByCompany.set(actor.companyId, people);
  }
  for (const [companyId, people] of peopleByCompany) {
    const rows = await queryRows<{ position: string }>(
      db,
      sql`select candidate.position from ${candidatesFrom(people)} where ${peopleWho(companyId)}`,
    );
    for (const row of rows) allowed.add(people[Number(row.position) - 1]!.actor);
  }
  return allowed;
}

/**
 * The actors, of those given, who see the task: for each the same answer as `canSeeTask`. Those
 * who see its board, and its followers (`tasksFollowedBy`), as in `visibleTasks`.
 */
export function actorsWhoSeeTask(
  db: Queryable,
  actors: Actor[],
  taskId: string,
): Promise<Set<Actor>> {
  const peopleWho = (companyId: string) => {
    // A task of another company, or none, has no board here and no followers.
    const boardOfTask = sql`(
      select ${tasks.boardId} from ${tasks}
      where ${tasks.id} = ${taskId} and ${tasks.companyId} = ${companyId}
    )`;
    return sql`(
      ${candidateSeesBoard(companyId, boardOfTask)}
      or candidate.user_id in (
        select ${taskFollowers.userId} from ${taskFollowers}
        inner join ${tasks} on ${tasks.id} = ${taskFollowers.taskId}
        where ${taskFollowers.taskId} = ${taskId} and ${tasks.companyId} = ${companyId}
      )
    )`;
  };
  return actorsWho(db, actors, peopleWho, (actor) => canSeeTask(db, actor, taskId));
}

/** The actors, of those given, who see the board: for each the same answer as `canSeeBoard`. */
export function actorsWhoSeeBoard(
  db: Queryable,
  actors: Actor[],
  boardId: string,
): Promise<Set<Actor>> {
  const peopleWho = (companyId: string) => candidateSeesBoard(companyId, boardId);
  return actorsWho(db, actors, peopleWho, (actor) => canSeeBoard(db, actor, boardId));
}

/**
 * Whether the actor may list the company's clients and projects. A guest may not: answer its
 * list request with 404.
 */
export function canSeeClientsAndProjects(db: Queryable, actor: Actor): Promise<boolean> {
  return isTrue(db, clientsAndProjectsScope(db, actor));
}

/**
 * Resolves when the actor can see the row; otherwise throws `AppError('not_found', 404)`,
 * the same error for a row that is hidden and for one that does not exist.
 */
export async function assertCanSee(
  kind: VisibleKind,
  db: Queryable,
  actor: Actor,
  id: string,
): Promise<void> {
  if (!(await canSee(kind, db, actor, id))) throw new AppError('not_found', 404);
}

/**
 * Whether the actor is one of the board's own admins: a person (never a guest) with
 * `board_members.is_admin` on it. Unlike `canAdminBoard`, company-wide reach does not count: this
 * is the fact the permission check (`assertCan` in the API, spec §23) adds to the person's profile
 * on that board only.
 */
export function isBoardAdmin(db: Queryable, actor: Actor, boardId: string): Promise<boolean> {
  const user = userOf(actor);
  if (!user || user.role === 'guest') return Promise.resolve(false);
  return isTrue(db, isAmong(boardId, boardsOfMember(db, actor, user.id, { admin: true })));
}

/** Which of these boards the actor is one of the admins of (`isBoardAdmin`), in one query. */
export async function boardAdminIdsAmong(
  db: Queryable,
  actor: Actor,
  boardIds: readonly string[],
): Promise<Set<string>> {
  const user = userOf(actor);
  if (!user || user.role === 'guest' || boardIds.length === 0) return new Set();
  const rows = await db
    .select({ id: boards.id })
    .from(boards)
    .where(
      all(
        inArray(boards.id, [...boardIds]),
        inArray(boards.id, boardsOfMember(db, actor, user.id, { admin: true })),
      ),
    );
  return new Set(rows.map((board) => board.id));
}

/** Ids of the boards the actor may administer (`canAdminBoard`), as a subquery. */
export function administeredBoardIds(db: Queryable, actor: Actor): SQL {
  const user = userOf(actor);
  const access: SQL[] = [companyWide(db, actor, 'admin')];
  if (user && user.role !== 'guest') {
    access.push(inArray(boards.id, boardsOfMember(db, actor, user.id, { admin: true })));
  }
  const scope = all(eq(boards.companyId, actor.companyId), any(...access));
  return sql`${db.select({ id: boards.id }).from(boards).where(scope)}`;
}

/**
 * Whether the actor may change the board itself: its settings, stages and members; and lock it,
 * give it to a team or delete it.
 */
export function canAdminBoard(db: Queryable, actor: Actor, boardId: string): Promise<boolean> {
  return isTrue(db, isAmong(boardId, administeredBoardIds(db, actor)));
}

/**
 * Whether the actor administers every board open to the team (`board_teams`) and, if the team was
 * chosen for any project (`project_viewer_teams`), manages projects: what putting a person in the
 * team opens to that person (see the top of this file).
 */
export function administersEverythingTeamOpens(
  db: Queryable,
  actor: Actor,
  teamId: string,
): Promise<boolean> {
  const boardsNotAdministered = db
    .select({ id: boardTeams.boardId })
    .from(boardTeams)
    .where(
      all(
        eq(boardTeams.teamId, teamId),
        eq(boardTeams.companyId, actor.companyId),
        notInArray(boardTeams.boardId, administeredBoardIds(db, actor)),
      ),
    );
  const projectsOfTeam = db
    .select({ id: projectViewerTeams.projectId })
    .from(projectViewerTeams)
    .where(
      all(eq(projectViewerTeams.teamId, teamId), eq(projectViewerTeams.companyId, actor.companyId)),
    );
  const managesProjects = userOf(actor)
    ? seesEveryProject(db, actor)
    : companyWide(db, actor, 'admin');
  return isTrue(
    db,
    sql`not ${exists(boardsNotAdministered)} and (not ${exists(projectsOfTeam)} or ${managesProjects})`,
  );
}

/** Day explanations are personal: only their author may read or save them. */
export function visibleTimeJustificationUserId(actor: Actor): string | null {
  return actor.kind === 'user' ? actor.userId : null;
}

/** MCP is available only to an active bot acting as itself, never a service or person. */
export async function canUseBotMcp(db: Queryable, actor: Actor): Promise<boolean> {
  if (actor.kind !== 'user' || !actor.userId) return false;
  const [bot] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, actor.userId),
        eq(users.companyId, actor.companyId),
        eq(users.isBot, true),
        eq(users.isActive, true),
      ),
    );
  return bot !== undefined;
}
