// Converts every permission profile stored before reaches existed to the switches and reaches
// that replace them, by the 1:1 port of docs/permissions.md (the reach spec's "The 1:1 port"), so
// that on the day reaches ship nobody gains or loses anything beyond the changes the owner
// accepted: an edit-others-only profile may also edit its own tasks, custom profiles lose
// adjusting others' hours, and moving tasks on a board one sees without being a member of it no
// longer asks a switch (`tasks.move_outside_membership`, dropped like the other old keys).
//
// A profile is converted once: `permission_profiles.has_reaches` marks it done, and every profile
// written since reaches exist is created with it. Only this conversion adds the board-admin lines
// a profile lacked, so a company that later turns them off is never "repaired" back. Administrador
// (every switch, always) and read-only profiles (no switches) are left as they are.
//
// Old keys are read by their stored strings, never through the catalogue, so the conversion keeps
// working after they leave it. Each profile whose switches change gets one
// `permission_profile.updated` event, by the system, with `reason: 'reach_conversion'`. The API
// runs it as it starts (server.ts); a company with nothing left to convert costs one read.
import {
  companies,
  grantOfRow,
  permissionProfileGrants,
  permissionProfiles,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  KEYS_REPLACED_BY_REACHES,
  NEW_PROFILE_GRANTS,
  permissionKeyList,
  reachesByKey,
  widestReach,
  type Grant,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, executeCommand, type CommandIO } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { writeGrants } from '../commands/permission-profiles.js';

/** A grant row as stored: the key as a string, which may be one reaches replaced. */
type StoredRow = { key: string; reach: string | null };

/** The rows of one profile, by key. */
type StoredRows = ReadonlyMap<string, string | null>;

const REPLACED_KEYS: readonly string[] = KEYS_REPLACED_BY_REACHES;

/**
 * The reach a switch that was on keeps: the stored one, as every check reads it (`grantOfRow`), or
 * the widest when none was stored (as before reaches), which is how far it reached.
 */
function keptReach(key: PermissionKey, stored: StoredRows): PermissionReach | null {
  return grantOfRow({ key, reach: stored.get(key) ?? null })?.reach ?? widestReach(key);
}

/** Editar tarefas: todas from editing others' tasks, as próprias from working on one's own. */
function editTasksGrant(stored: StoredRows): Grant | null {
  if (stored.has('tasks.edit_others')) return { key: 'tasks.edit', reach: 'all' };
  if (stored.has('tasks.work_on_own')) return { key: 'tasks.edit', reach: 'own' };
  if (stored.has('tasks.edit')) {
    return { key: 'tasks.edit', reach: keptReach('tasks.edit', stored) };
  }
  return null;
}

/**
 * Atribuir: todos for whoever could choose assignees before (on their own task, on anyone's, or
 * on a task they created).
 */
function assignGrant(stored: StoredRows): Grant | null {
  const couldAssign = ['tasks.work_on_own', 'tasks.edit_others', 'tasks.create'];
  if (couldAssign.some((key) => stored.has(key))) return { key: 'tasks.assign', reach: 'all' };
  if (stored.has('tasks.assign')) {
    return { key: 'tasks.assign', reach: keptReach('tasks.assign', stored) };
  }
  return null;
}

/** The grant `key` becomes in a profile stored as `stored`, or null when it ends up off. */
function convertedGrant(key: PermissionKey, stored: StoredRows): Grant | null {
  if (REPLACED_KEYS.includes(key)) return null;
  if (key === 'tasks.edit') return editTasksGrant(stored);
  if (key === 'tasks.assign') return assignGrant(stored);
  // Editar pessoas also covered holidays and schedules; alone, this switch did nothing.
  if (key === 'lists.schedules_and_calendar') {
    return stored.has('people.edit') ? { key, reach: null } : null;
  }
  // Justifying a day asked Ajustar horas; alone, Justificar dias did nothing.
  if (key === 'time.justify_days') {
    return stored.has('time.adjust_own') ? { key, reach: null } : null;
  }
  // Board admins always had these on their boards, whatever their profile said.
  const boardAdminLine = NEW_PROFILE_GRANTS.find((grant) => grant.key === key);
  if (boardAdminLine && !stored.has(key)) return boardAdminLine;
  if (!stored.has(key)) return null;
  return { key, reach: keptReach(key, stored) };
}

/** What a profile stored as `rows` becomes, in catalogue order. */
export function convertedGrants(rows: readonly StoredRow[]): Grant[] {
  const stored: StoredRows = new Map(rows.map((row) => [row.key, row.reach]));
  const grants: Grant[] = [];
  for (const key of permissionKeyList) {
    const grant = convertedGrant(key, stored);
    if (grant) grants.push(grant);
  }
  return grants;
}

/**
 * The keys and reaches a profile had, as its event's `before` names them: replaced keys included,
 * rows of keys nobody knows left out (the event refuses those, and they never did anything).
 */
function storedSide(rows: readonly StoredRow[]) {
  const order = [...permissionKeyList, ...REPLACED_KEYS];
  const keys = rows
    .map((row) => row.key)
    .filter((key) => order.includes(key))
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const grants = rows.map(grantOfRow).filter((grant) => grant !== null);
  return { grants: keys, reaches: reachesByKey(grants) };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.join() === b.join();
const sameReaches = (a: object, b: object) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

type ProfileToConvert = { id: string; companyId: string };

/**
 * What a conversion did: the ids of the profiles whose switches changed and, among them, how many
 * took each of the two changes worth a count (see the top).
 */
export type ConversionResult = {
  changedProfileIds: string[];
  /** Edited only others' tasks, and now their own too. */
  gainedOwnTasks: number;
  /** Adjusted others' hours, and no longer do. */
  lostAdjustingOthersTime: number;
};

const nothingConverted = (): ConversionResult => ({
  changedProfileIds: [],
  gainedOwnTasks: 0,
  lostAdjustingOthersTime: 0,
});

/**
 * Converts one profile. Writes its grants and one event only when what it holds changes; marks it
 * converted either way. Adds what it did to `result`.
 */
async function convertProfile(
  tx: Tx,
  now: Date,
  io: CommandIO,
  profile: ProfileToConvert,
  result: ConversionResult,
): Promise<void> {
  const rows = await tx
    .select({ key: permissionProfileGrants.permissionKey, reach: permissionProfileGrants.reach })
    .from(permissionProfileGrants)
    .where(eq(permissionProfileGrants.profileId, profile.id));
  const before = storedSide(rows);
  const converted = convertedGrants(rows);
  const after = { grants: converted.map((grant) => grant.key), reaches: reachesByKey(converted) };

  const grantsChanged = !sameList(before.grants, after.grants);
  const reachesChanged = !sameReaches(before.reaches, after.reaches);
  if (!grantsChanged && !reachesChanged) {
    await tx
      .update(permissionProfiles)
      .set({ hasReaches: true })
      .where(eq(permissionProfiles.id, profile.id));
    return;
  }

  await writeGrants(tx, profile, converted, now);
  await tx
    .update(permissionProfiles)
    .set({ hasReaches: true, updatedAt: now })
    .where(eq(permissionProfiles.id, profile.id));
  io.emit({
    type: 'permission_profile.updated',
    entityType: 'permission_profile',
    entityId: profile.id,
    payload: {
      reason: 'reach_conversion',
      before: {
        ...(grantsChanged ? { grants: before.grants } : {}),
        ...(reachesChanged ? { reaches: before.reaches } : {}),
      },
      after: {
        ...(grantsChanged ? { grants: after.grants } : {}),
        ...(reachesChanged ? { reaches: after.reaches } : {}),
      },
    },
  });

  const held = new Set(rows.map((row) => row.key));
  result.changedProfileIds.push(profile.id);
  if (held.has('tasks.edit_others') && !held.has('tasks.work_on_own')) result.gainedOwnTasks += 1;
  if (held.has('time.adjust_others')) result.lostAdjustingOthersTime += 1;
}

/**
 * Converts every profile of the actor's company not yet converted, except Administrador and
 * read-only ones. Only the system runs it.
 */
export const convertProfilesToReaches = defineCommand({
  name: 'permissionProfiles.convertToReaches',
  input: z.strictObject({}),
  async run(tx, ctx, _input, io): Promise<ConversionResult> {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const profiles = await tx
      .select({ id: permissionProfiles.id, companyId: permissionProfiles.companyId })
      .from(permissionProfiles)
      .where(
        and(
          eq(permissionProfiles.companyId, ctx.actor.companyId),
          eq(permissionProfiles.hasReaches, false),
          eq(permissionProfiles.isReadOnly, false),
          or(isNull(permissionProfiles.builtInRole), ne(permissionProfiles.builtInRole, 'admin')),
        ),
      )
      .orderBy(permissionProfiles.id)
      .for('update');

    const result = nothingConverted();
    for (const profile of profiles) await convertProfile(tx, ctx.now, io, profile, result);
    return result;
  },
});

/**
 * Runs `convertProfilesToReaches` for every company, oldest first, each in its own transaction: one
 * that fails keeps the companies before it converted, and the next start goes on from there.
 * Returns what it did in all of them.
 */
export async function convertProfilesOfEveryCompany(
  db: Db,
  now = new Date(),
): Promise<ConversionResult> {
  const everyCompany = await db.select({ id: companies.id }).from(companies).orderBy(companies.id);
  const total = nothingConverted();
  for (const company of everyCompany) {
    const { result } = await executeCommand(
      db,
      { actor: systemActor(company.id), now },
      convertProfilesToReaches,
      {},
    );
    total.changedProfileIds.push(...result.changedProfileIds);
    total.gainedOwnTasks += result.gainedOwnTasks;
    total.lostAdjustingOthersTime += result.lostAdjustingOthersTime;
  }
  return total;
}
