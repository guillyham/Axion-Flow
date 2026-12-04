// Who is chosen to see a project that is not "Visível para todos": reading the two lists
// (`project_viewers`, `project_viewer_teams`), checking a new choice, and writing it. Used by
// `projects.update` (Configurações › Visibilidade) and `teams.delete`; the rule that uses the
// lists is in packages/db/src/visibility.ts.
//
// The lists are kept sorted by id, so an event's `before` and `after` compare as plain arrays and
// sending the same people in another order is not a change.
import {
  assertCanSee,
  projectViewers,
  projectViewerTeams,
  teams,
  users,
  type Db,
  type Tx,
} from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';

export type ProjectViewers = { viewerUserIds: string[]; viewerTeamIds: string[] };

const sortedIds = (ids: Iterable<string>) => [...ids].sort();

/** The people and the teams chosen to see the project, each sorted by id. */
export async function viewersOf(db: Db | Tx, projectId: string): Promise<ProjectViewers> {
  const people = await db
    .select({ id: projectViewers.userId })
    .from(projectViewers)
    .where(eq(projectViewers.projectId, projectId));
  const chosenTeams = await db
    .select({ id: projectViewerTeams.teamId })
    .from(projectViewerTeams)
    .where(eq(projectViewerTeams.projectId, projectId));
  return {
    viewerUserIds: sortedIds(people.map((row) => row.id)),
    viewerTeamIds: sortedIds(chosenTeams.map((row) => row.id)),
  };
}

/** Each id once, ignoring case, as the database compares them. */
function distinctIds(ids: readonly string[]): string[] {
  const byFoldedId = new Map(ids.map((id) => [id.toUpperCase(), id]));
  return [...byFoldedId.values()];
}

/**
 * The people to choose, as the database spells their ids, sorted. Someone the actor cannot see
 * (or who does not exist) → `not_found`. A guest → `validation`: guests see no project at all
 * (visibility.ts), so choosing one would promise access that does not happen.
 */
export async function chosenUserIds(tx: Tx, actor: Actor, ids: readonly string[]) {
  const wanted = distinctIds(ids);
  for (const id of wanted) await assertCanSee('user', tx, actor, id);
  if (wanted.length === 0) return [];
  const rows = await tx
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.companyId, actor.companyId), inArray(users.id, wanted)));
  if (rows.some((row) => row.role === 'guest')) {
    throw new AppError('validation', 400, undefined, 'Guests cannot be chosen to see a project');
  }
  return sortedIds(rows.map((row) => row.id));
}

/** The teams to choose, as the database spells their ids, sorted. A hidden team → `not_found`. */
export async function chosenTeamIds(tx: Tx, actor: Actor, ids: readonly string[]) {
  const wanted = distinctIds(ids);
  for (const id of wanted) await assertCanSee('team', tx, actor, id);
  if (wanted.length === 0) return [];
  const rows = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.companyId, actor.companyId), inArray(teams.id, wanted)));
  return sortedIds(rows.map((row) => row.id));
}

type ProjectRef = { id: string; companyId: string };

/** What a new list adds to the old one and what it takes away. */
function difference(before: readonly string[], after: readonly string[]) {
  const kept = new Set(after);
  const had = new Set(before);
  return {
    added: after.filter((id) => !had.has(id)),
    removed: before.filter((id) => !kept.has(id)),
  };
}

/**
 * Makes the project's chosen people `after` (they were `before`). Only the differences are
 * written, so someone who stays keeps the day they were chosen (`report_project_viewers`).
 */
export async function replaceViewerUsers(
  tx: Tx,
  project: ProjectRef,
  lists: { before: string[]; after: string[] },
  now: Date,
) {
  const { added, removed } = difference(lists.before, lists.after);
  if (removed.length > 0) {
    await tx
      .delete(projectViewers)
      .where(
        and(eq(projectViewers.projectId, project.id), inArray(projectViewers.userId, removed)),
      );
  }
  if (added.length === 0) return;
  await tx.insert(projectViewers).values(
    added.map((userId) => ({
      projectId: project.id,
      userId,
      companyId: project.companyId,
      createdAt: now,
    })),
  );
}

/** Makes the project's chosen teams `after` (they were `before`), like `replaceViewerUsers`. */
export async function replaceViewerTeams(
  tx: Tx,
  project: ProjectRef,
  lists: { before: string[]; after: string[] },
  now: Date,
) {
  const { added, removed } = difference(lists.before, lists.after);
  if (removed.length > 0) {
    await tx
      .delete(projectViewerTeams)
      .where(
        and(
          eq(projectViewerTeams.projectId, project.id),
          inArray(projectViewerTeams.teamId, removed),
        ),
      );
  }
  if (added.length === 0) return;
  await tx.insert(projectViewerTeams).values(
    added.map((teamId) => ({
      projectId: project.id,
      teamId,
      companyId: project.companyId,
      createdAt: now,
    })),
  );
}

/** The projects a team was chosen for, with its whole list of chosen teams, sorted by id. */
export async function projectsChosenForTeam(tx: Tx, teamId: string) {
  const rows = await tx
    .select({ projectId: projectViewerTeams.projectId })
    .from(projectViewerTeams)
    .where(eq(projectViewerTeams.teamId, teamId));
  const projects = [];
  for (const { projectId } of rows) {
    const { viewerTeamIds } = await viewersOf(tx, projectId);
    projects.push({ projectId, viewerTeamIds });
  }
  return projects;
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * What a change of the project's chosen people and teams really changes, for the `before` and
 * `after` of `project.updated`: only the lists sent that differ from the stored ones. A list not
 * sent stays as it is.
 */
export async function viewerChanges(
  tx: Tx,
  actor: Actor,
  projectId: string,
  wanted: { viewerUserIds?: string[] | undefined; viewerTeamIds?: string[] | undefined },
) {
  const current = await viewersOf(tx, projectId);
  const next: Partial<ProjectViewers> = {};
  if (wanted.viewerUserIds !== undefined) {
    next.viewerUserIds = await chosenUserIds(tx, actor, wanted.viewerUserIds);
  }
  if (wanted.viewerTeamIds !== undefined) {
    next.viewerTeamIds = await chosenTeamIds(tx, actor, wanted.viewerTeamIds);
  }
  const before: Partial<ProjectViewers> = {};
  const after: Partial<ProjectViewers> = {};
  for (const key of ['viewerUserIds', 'viewerTeamIds'] as const) {
    const value = next[key];
    if (value === undefined || sameIds(value, current[key])) continue;
    before[key] = current[key];
    after[key] = value;
  }
  return { current, before, after, changed: Object.keys(after).length > 0 };
}

/** Writes what `viewerChanges` found. */
export async function writeViewerChanges(
  tx: Tx,
  project: ProjectRef,
  change: Awaited<ReturnType<typeof viewerChanges>>,
  now: Date,
) {
  const { current, after } = change;
  if (after.viewerUserIds !== undefined) {
    const lists = { before: current.viewerUserIds, after: after.viewerUserIds };
    await replaceViewerUsers(tx, project, lists, now);
  }
  if (after.viewerTeamIds !== undefined) {
    const lists = { before: current.viewerTeamIds, after: after.viewerTeamIds };
    await replaceViewerTeams(tx, project, lists, now);
  }
}
