// Records one error in the registry (packages/db/src/schema/errors.ts): finds or creates its group
// by fingerprint, adds the occurrence, counts the person, and removes the group's occurrences
// beyond the newest `ERROR_OCCURRENCES_KEPT`.
//
// Not a command: recording is how the system watches itself, not a domain change, and writing an
// event per error would let a burst of errors flood the permanent `events` table. The one domain
// change that can follow, reopening a resolved group that happens again, goes through
// `executeCommand` with its event.
import { createHash } from 'node:crypto';
import { errorGroups, errorGroupUsers, errorOccurrences, type Db, type Tx } from '@rr/db';
import {
  cleanText,
  ERROR_MESSAGE_MAX,
  ERROR_OCCURRENCES_KEPT,
  ERROR_PATH_MAX,
  ERROR_STACK_MAX,
  fingerprintSource,
  newId,
  topStackFrame,
  type ErrorKind,
} from '@rr/shared';
import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { updateErrorGroupStatus } from '../commands/error-groups.js';

export type ErrorToRecord = {
  companyId: string;
  /** Who ran into it; null when nobody was signed in. */
  userId: string | null;
  kind: ErrorKind;
  message: string;
  stack: string | null;
  /** The route the group is known by: an API route pattern or `routePattern(path)`. */
  route: string;
  /** Where exactly it happened, without query. */
  path: string;
  method?: string | null;
  statusCode?: number | null;
  requestId?: string | null;
  userAgent?: string | null;
  appBuild?: string | null;
  note?: string | null;
  occurredAt: Date;
};

const TOP_FRAME_MAX = 500;

/** The first `max` characters (code points, as PostgreSQL counts them) of `text`. */
export function truncated(text: string, max: number): string {
  const characters = [...text];
  return characters.length <= max ? text : characters.slice(0, max).join('');
}

/** The group's fingerprint: SHA-256 of the company and `fingerprintSource`, so companies never share a group. */
export function errorFingerprint(
  companyId: string,
  parts: Parameters<typeof fingerprintSource>[0],
): string {
  return createHash('sha256')
    .update(`${companyId}\n${fingerprintSource(parts)}`)
    .digest('hex');
}

/** Adds one to the group (creating it if new) and answers its id and its status before this. */
async function countInGroup(
  tx: Tx,
  error: ErrorToRecord,
  fields: { message: string; topFrame: string | null; route: string },
): Promise<{ id: string; previousStatus: string | null }> {
  const fingerprint = errorFingerprint(error.companyId, { kind: error.kind, ...fields });
  const [existing] = await tx
    .select({ id: errorGroups.id, status: errorGroups.status })
    .from(errorGroups)
    .where(eq(errorGroups.fingerprint, fingerprint))
    .for('update');

  if (existing) {
    await tx
      .update(errorGroups)
      .set({
        occurrenceCount: sql`${errorGroups.occurrenceCount} + 1`,
        lastSeenAt: sql`greatest(${errorGroups.lastSeenAt}, ${error.occurredAt})`,
        updatedAt: error.occurredAt,
      })
      .where(eq(errorGroups.id, existing.id));
    return { id: existing.id, previousStatus: existing.status };
  }

  const id = newId();
  // Two first occurrences at once both find no group; the second insert then only counts.
  await tx
    .insert(errorGroups)
    .values({
      id,
      companyId: error.companyId,
      fingerprint,
      kind: error.kind,
      ...fields,
      status: 'open',
      firstSeenAt: error.occurredAt,
      lastSeenAt: error.occurredAt,
      occurrenceCount: 1,
      userCount: 0,
      createdAt: error.occurredAt,
      updatedAt: error.occurredAt,
    })
    .onConflictDoUpdate({
      target: errorGroups.fingerprint,
      set: { occurrenceCount: sql`${errorGroups.occurrenceCount} + 1` },
    });
  const [group] = await tx
    .select({ id: errorGroups.id })
    .from(errorGroups)
    .where(eq(errorGroups.fingerprint, fingerprint));
  return { id: group!.id, previousStatus: null };
}

/** Counts the person once per group: `error_group_users` holds who was counted already. */
async function countPerson(tx: Tx, groupId: string, userId: string, at: Date): Promise<void> {
  const inserted = await tx
    .insert(errorGroupUsers)
    .values({ groupId, userId, createdAt: at })
    .onConflictDoNothing()
    .returning({ groupId: errorGroupUsers.groupId });
  if (inserted.length === 0) return;
  await tx
    .update(errorGroups)
    .set({ userCount: sql`${errorGroups.userCount} + 1` })
    .where(eq(errorGroups.id, groupId));
}

/** Removes the group's occurrences beyond the newest `ERROR_OCCURRENCES_KEPT`. */
async function keepNewestOccurrences(tx: Tx, groupId: string): Promise<void> {
  const newest = await tx
    .select({ id: errorOccurrences.id })
    .from(errorOccurrences)
    .where(eq(errorOccurrences.groupId, groupId))
    .orderBy(desc(errorOccurrences.occurredAt), desc(errorOccurrences.id))
    .limit(ERROR_OCCURRENCES_KEPT);
  if (newest.length < ERROR_OCCURRENCES_KEPT) return;
  await tx.delete(errorOccurrences).where(
    and(
      eq(errorOccurrences.groupId, groupId),
      notInArray(
        errorOccurrences.id,
        newest.map((row) => row.id),
      ),
    ),
  );
}

/**
 * Records the error and answers the ids of its group and occurrence. A resolved group that
 * happens again is reopened (by the system, with its event); an ignored one stays ignored.
 */
export async function recordError(
  db: Db,
  error: ErrorToRecord,
): Promise<{ groupId: string; occurrenceId: string }> {
  const message = truncated(cleanText(error.message), ERROR_MESSAGE_MAX) || '(no message)';
  const stack = error.stack === null ? null : truncated(error.stack, ERROR_STACK_MAX);
  const topFrame = topStackFrame(stack);
  const fields = {
    message,
    topFrame: topFrame === null ? null : truncated(topFrame, TOP_FRAME_MAX),
    route: truncated(error.route, ERROR_PATH_MAX),
  };
  const occurrenceId = newId();

  const group = await db.transaction(async (tx) => {
    const counted = await countInGroup(tx, error, fields);
    await tx.insert(errorOccurrences).values({
      id: occurrenceId,
      companyId: error.companyId,
      groupId: counted.id,
      userId: error.userId,
      occurredAt: error.occurredAt,
      message,
      stack,
      path: truncated(error.path, ERROR_PATH_MAX),
      method: error.method ?? null,
      statusCode: error.statusCode ?? null,
      requestId: error.requestId ?? null,
      userAgent: error.userAgent ?? null,
      appBuild: error.appBuild ?? null,
      note: error.note ?? null,
      createdAt: error.occurredAt,
    });
    if (error.userId !== null) await countPerson(tx, counted.id, error.userId, error.occurredAt);
    await keepNewestOccurrences(tx, counted.id);
    return counted;
  });

  if (group.previousStatus === 'resolved') {
    await executeCommand(
      db,
      { actor: systemActor(error.companyId), now: error.occurredAt },
      updateErrorGroupStatus,
      { id: group.id, status: 'open' },
    );
  }
  return { groupId: group.id, occurrenceId };
}
