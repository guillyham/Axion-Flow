import { foldedLike as like } from '@rr/db';
// Imports the people of the company from Runrun.it (GET /users; spec §10).
//
// Imported people have no password, so they cannot log in until one is set for them (spec §10:
// an invite or reset link at cutover). Runrun.it's administrators become admins, its managers
// managers, everybody else a member; each gets the built-in permission profile of that role
// (spec §11, §23: Runrun.it has no named profiles, only per-person flags, so the role is the
// mapping). Role and profile are set once, when the person is created, so a change made here is
// never undone by a re-import. Only the name and the email follow Runrun.it.
//
// People log in with a username (no email login, decided 2026-11-28). An imported person's
// username is their first name without accents (`Aércio Silva` → `aercio`); taken by anybody in
// any company, the next name is added (`aercio.silva`), then a number (`aercio.silva-2`). It is
// set once, on creation. The email is optional: a person without a valid one comes in without it.
//
// A former person (`former-people.ts`: somebody a task or comment named who was no longer in
// GET /users) who is listed here again was rehired: the same row becomes active, with the role
// Runrun.it gives them now. Somebody deactivated here stays inactive.
//
// Someone already here is found by their Runrun.it id first, then by email when both have one
// (the admin who ran `dev:seed-admin`, say): they are linked to their Runrun.it id instead of
// being created twice, and keep their username, role and password.
import { events, users, type Tx } from '@rr/db';
import {
  cleanText,
  newId,
  USERNAME_MAX_LENGTH,
  usernameFrom,
  usernamesFromName,
  withSuffix,
  type Actor,
} from '@rr/shared';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { profileForNewPerson } from '../commands/permission-profiles.js';
import { changedFields } from '../commands/changes.js';
import {
  addImportedId,
  importedText,
  externalIdsOf,
  importedIds,
  noCounts,
  SOURCE,
  type ImportCounts,
} from './imported-rows.js';

const ENTITY_TYPE = 'user';

/** One person as GET /users returns them (only the fields we use). `id` is a slug. */
export const runrunitUser = z.object({
  id: z.string().min(1).max(191),
  name: z.string(),
  email: z.string().nullable().optional(),
  is_master: z.boolean().nullable().optional(),
  is_manager: z.boolean().nullable().optional(),
  language: z.string().nullable().optional(),
});

export type RunrunitUser = z.output<typeof runrunitUser>;

type Role = NonNullable<Actor['role']>;

/** Runrun.it's administrator → admin, its manager → manager, anybody else → member. */
export function roleOf(user: RunrunitUser): Role {
  if (user.is_master) return 'admin';
  if (user.is_manager) return 'manager';
  return 'member';
}

const emailSchema = z.email().max(255);

type ImportedFields = { name: string; email: string | null };

/** What a re-import may change: the name and email, and for a rehired former person more. */
type UpdatedFields = ImportedFields & { isActive?: boolean; role?: Role; profileId?: string };

/** The fields that follow Runrun.it. An email that is missing or not valid is left out. */
function toFields(user: RunrunitUser): ImportedFields {
  const email = cleanText(user.email ?? '').toLowerCase();
  const validEmail = emailSchema.safeParse(email).success ? email : null;
  const name = importedText(user.name, 255) || validEmail || user.id;
  return { name, email: validEmail };
}

/** Our supported languages are `pt-BR` and its siblings; anything else falls back to `pt-BR`. */
function localeOf(user: RunrunitUser): string {
  const language = (user.language ?? '').trim();
  return language.length > 0 && language.length <= 16 ? language : 'pt-BR';
}

type UserRow = typeof users.$inferSelect;

async function lockUsers(tx: Tx, ids: string[]): Promise<Map<string, UserRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(users).where(inArray(users.id, ids)).for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

async function userWithEmail(tx: Tx, companyId: string, email: string | null) {
  if (email === null) return undefined;
  const [row] = await tx
    .select()
    .from(users)
    .where(and(eq(users.companyId, companyId), eq(users.email, email)))
    .for('update');
  return row;
}

/**
 * The first of the person's usernames (`usernamesFromName`: `aercio`, then `aercio.silva`) that
 * nobody has yet in any company, else the last one numbered (`aercio.silva-2`, `-3` …). A name
 * with no usable part falls back to the Runrun.it id. The row lock on the candidates
 * (`for update`) keeps a concurrent import from taking the same one between this check and the
 * insert; the unique key is the last word.
 */
export async function freeUsername(tx: Tx, name: string, runrunitId: string): Promise<string> {
  const fromName = usernamesFromName(name);
  const candidates = fromName.length > 0 ? fromName : [usernameFrom(runrunitId)];
  // Every candidate starts with the first one; a long one is cut to make room for the number,
  // so look for everything sharing a prefix short enough to be in all of them.
  const prefix = candidates[0]!.slice(0, USERNAME_MAX_LENGTH - SUFFIX_ROOM);
  const rows = await tx
    .select({ username: users.username })
    .from(users)
    .where(like(users.username, `${escapeLike(prefix)}%`))
    .for('update');
  const taken = new Set(rows.map((row) => row.username));
  const free = candidates.find((candidate) => !taken.has(candidate));
  if (free !== undefined) return free;
  const last = candidates[candidates.length - 1]!;
  for (let number = 2; ; number++) {
    const numbered = withSuffix(last, number);
    if (!taken.has(numbered)) return numbered;
  }
}

/** Room `withSuffix` may take from a long base: a dash and up to 9 digits. */
const SUFFIX_ROOM = 10;

/** `_` is a LIKE wildcard and may be in a username; `%` and `\` cannot, but cost nothing. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

async function createImportedUser(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  user: RunrunitUser,
  fields: ImportedFields,
): Promise<void> {
  const role = roleOf(user);
  const after = {
    username: await freeUsername(tx, fields.name, user.id),
    ...fields,
    role,
    profileId: await profileForNewPerson(tx, ctx.actor, role, undefined),
    isActive: true,
    locale: localeOf(user),
  };
  const userId = newId();
  await tx.insert(users).values({
    id: userId,
    companyId: ctx.actor.companyId,
    ...after,
    passwordHash: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  await addImportedId(tx, ctx, ENTITY_TYPE, user.id, userId);
  io.emit({
    type: 'user.imported',
    entityType: ENTITY_TYPE,
    entityId: userId,
    payload: { source: SOURCE, externalId: user.id, before: null, after },
  });
}

/**
 * Whether the person is inactive because the importer created them as former, and not because
 * somebody deactivated them since: the last event that set their active flag is that creation.
 */
async function isStillFormer(tx: Tx, person: UserRow): Promise<boolean> {
  if (person.isActive) return false;
  const [last] = await tx
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.entityType, ENTITY_TYPE),
        eq(events.entityId, person.id),
        isNotNull(sql`(${events.payload}#>'{after,isActive}')`),
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  return (last?.payload as { isFormer?: boolean } | undefined)?.isFormer === true;
}

/**
 * The fields to bring up to date: a rehired former person also becomes active, in their role and
 * its built-in profile.
 */
async function fieldsToUpdate(
  tx: Tx,
  ctx: CommandContext,
  existing: UserRow,
  user: RunrunitUser,
  fields: ImportedFields,
): Promise<UpdatedFields> {
  if (!(await isStillFormer(tx, existing))) return fields;
  const role = roleOf(user);
  const profileId = await profileForNewPerson(tx, ctx.actor, role, undefined);
  return { ...fields, isActive: true, role, profileId };
}

async function updateImportedUser(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  existing: UserRow,
  externalId: string,
  fields: UpdatedFields,
): Promise<boolean> {
  const { before, after, changed } = changedFields(existing, fields);
  if (!changed) return false;
  await tx
    .update(users)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(users.id, existing.id));
  io.emit({
    type: 'user.imported',
    entityType: ENTITY_TYPE,
    entityId: existing.id,
    payload: { source: SOURCE, externalId, before, after },
  });
  return true;
}

/**
 * Creates or updates the people of one GET /users page. Input: `{ records }`. Emits
 * `user.imported` per created or changed person; linking someone already here by email emits
 * nothing, since nothing of theirs changes.
 */
export const importUsersCommand = defineCommand({
  name: 'users.import',
  input: z.strictObject({ records: z.array(runrunitUser) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const ourIds = await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(input.records));
    const rows = await lockUsers(tx, [...ourIds.values()]);

    for (const user of input.records) {
      const fields = toFields(user);
      const existing = rows.get(ourIds.get(user.id) ?? '');
      if (existing) {
        const updated = await fieldsToUpdate(tx, ctx, existing, user, fields);
        const changed = await updateImportedUser(tx, ctx, io, existing, user.id, updated);
        counts[changed ? 'updated' : 'unchanged'] += 1;
        continue;
      }
      const sameEmail = await userWithEmail(tx, companyId, fields.email);
      if (sameEmail) {
        await addImportedId(tx, ctx, ENTITY_TYPE, user.id, sameEmail.id);
        counts.unchanged += 1;
        continue;
      }
      await createImportedUser(tx, ctx, io, user, fields);
      counts.created += 1;
    }
    return counts;
  },
});
