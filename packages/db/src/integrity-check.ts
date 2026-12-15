// `pnpm db:check`: a read-only integrity report (spec §28).
//
// The foreign keys already refuse most broken data, so this looks for what they cannot see:
// - external refs (`external_refs.internal_id`) to rows that are gone;
// - notifications whose `data` names a comment or chain item that is gone;
// - attachment rows whose file is missing from RR_FILES_DIR, and files there no row uses
//   (a file the worker could not remove, or one left by the 0017 purge of soft-deleted rows);
// - task counters behind the highest number used, deleted numbers included (the next task
//   would collide);
// - history (`events`) of a task, comment or file that is gone with no event saying it was
//   deleted, nor its task's or (for a file) its comment's (a row removed by hand, outside the
//   commands).
//
// It only reads: SELECTs and a directory listing. It never fixes anything; what to do with a
// finding is a person's call. Exit code 1 when it finds anything, so it can run in a cron job.
//
//   pnpm db:check                  the `pnpm dev` database and files folder (scripts/dev.ts)
//   pnpm --filter @rr/db check     any database: reads DATABASE_URL and RR_FILES_DIR, like the API
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { createDb, queryRows, type Db } from './client.js';

export type IntegrityCheckName =
  | 'broken_external_ref'
  | 'broken_notification_ref'
  | 'attachment_without_file'
  | 'file_without_attachment'
  | 'photo_without_file'
  | 'counter_behind'
  | 'event_entity_gone';

export type IntegrityProblem = {
  check: IntegrityCheckName;
  /** The company the problem is in; null for a file on disk, which belongs to no company. */
  companyId: string | null;
  detail: string;
};

/** The table behind each `external_refs.entity_type` the importer writes. */
const EXTERNAL_REF_TABLES: Record<string, string> = {
  user: 'users',
  team: 'teams',
  client: 'clients',
  project: 'projects',
  task_type: 'task_types',
  board: 'boards',
  task: 'tasks',
  comment: 'task_comments',
  attachment: 'attachments',
};

/** The entities whose history is checked, their table, and the event that says one was deleted. */
const DELETABLE_ENTITIES = [
  { entityType: 'task', table: 'tasks', deletedEvent: 'task.deleted' },
  { entityType: 'comment', table: 'task_comments', deletedEvent: 'comment.deleted' },
  { entityType: 'attachment', table: 'attachments', deletedEvent: 'attachment.deleted' },
];

async function brokenExternalRefs(db: Db): Promise<IntegrityProblem[]> {
  const problems: IntegrityProblem[] = [];
  for (const [entityType, table] of Object.entries(EXTERNAL_REF_TABLES)) {
    const rows = await queryRows<{
      companyId: string;
      source: string;
      externalId: string;
      internalId: string;
    }>(
      db,
      sql`SELECT r.company_id AS "companyId", r.source, r.external_id AS "externalId",
                 r.internal_id AS "internalId"
          FROM external_refs r
          LEFT JOIN ${sql.identifier(table)} target ON target.id = r.internal_id
          WHERE r.entity_type = ${entityType} AND target.id IS NULL
          ORDER BY r.company_id, r.external_id`,
    );
    for (const row of rows) {
      problems.push({
        check: 'broken_external_ref',
        companyId: row.companyId,
        detail: `${row.source} ${entityType} ${row.externalId} → ${row.internalId}, which does not exist`,
      });
    }
  }
  return problems;
}

async function brokenNotificationRefs(db: Db): Promise<IntegrityProblem[]> {
  const rows = await queryRows<{ companyId: string; id: string; field: string; target: string }>(
    db,
    sql`SELECT n.company_id AS "companyId", n.id, 'commentId' AS field,
               (n.data->>'commentId') AS target
        FROM notifications n
        LEFT JOIN task_comments c ON c.id = (n.data->>'commentId')
        WHERE (n.data->'commentId') IS NOT NULL AND c.id IS NULL
        UNION ALL
        SELECT n.company_id, n.id, 'followupId',
               (n.data->>'followupId')
        FROM notifications n
        LEFT JOIN task_followups f ON f.id = (n.data->>'followupId')
        WHERE (n.data->'followupId') IS NOT NULL AND f.id IS NULL
        ORDER BY "companyId", id`,
  );
  return rows.map((row) => ({
    check: 'broken_notification_ref',
    companyId: row.companyId,
    detail: `notification ${row.id}: ${row.field} ${row.target} does not exist`,
  }));
}

/** The names in the files folder; none when the folder does not exist yet. */
async function filesOnDisk(filesDir: string): Promise<Set<string>> {
  try {
    const entries = await readdir(filesDir, { withFileTypes: true });
    return new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }
}

async function filesAndRows(db: Db, filesDir: string): Promise<IntegrityProblem[]> {
  const onDisk = await filesOnDisk(filesDir);
  const rows = await queryRows<{ companyId: string; id: string; fileKey: string }>(
    db,
    sql`SELECT company_id AS "companyId", id, file_key AS "fileKey" FROM attachments
        ORDER BY company_id, id`,
  );
  // People's photos (Meu perfil) live in the same folder.
  const photos = await queryRows<{ companyId: string; id: string; fileKey: string }>(
    db,
    sql`SELECT company_id AS "companyId", id, avatar_file_key AS "fileKey" FROM users
        WHERE avatar_file_key IS NOT NULL ORDER BY company_id, id`,
  );
  const usedKeys = new Set([...rows, ...photos].map((row) => row.fileKey));
  const problems: IntegrityProblem[] = rows
    .filter((row) => !onDisk.has(row.fileKey))
    .map((row) => ({
      check: 'attachment_without_file',
      companyId: row.companyId,
      detail: `attachment ${row.id}: file ${row.fileKey} is not in ${filesDir}`,
    }));
  for (const photo of photos) {
    if (onDisk.has(photo.fileKey)) continue;
    problems.push({
      check: 'photo_without_file',
      companyId: photo.companyId,
      detail: `user ${photo.id}: photo ${photo.fileKey} is not in ${filesDir}`,
    });
  }
  for (const name of [...onDisk].sort()) {
    if (usedKeys.has(name)) continue;
    problems.push({
      check: 'file_without_attachment',
      companyId: null,
      detail: `file ${name} in ${filesDir} is used by no attachment or photo`,
    });
  }
  return problems;
}

async function countersBehind(db: Db): Promise<IntegrityProblem[]> {
  const rows = await queryRows<{ companyId: string; lastNumber: number | null; highest: number }>(
    db,
    sql`SELECT used.company_id AS "companyId", c.last_number AS "lastNumber",
               MAX(used.number) AS highest
        FROM (SELECT company_id, number FROM tasks
              UNION ALL SELECT company_id, number FROM deleted_tasks) used
        LEFT JOIN task_counters c ON c.company_id = used.company_id
        GROUP BY used.company_id, c.last_number
        HAVING c.last_number IS NULL OR c.last_number < MAX(used.number)
        ORDER BY used.company_id`,
  );
  return rows.map((row) => ({
    check: 'counter_behind',
    companyId: row.companyId,
    detail:
      row.lastNumber === null
        ? `there is no task counter, but #${row.highest} is already used`
        : `task counter is at ${row.lastNumber}, but #${row.highest} is already used`,
  }));
}

/**
 * The files among these that went with a deleted comment. A comment deleted since 0017 writes an
 * `attachment.deleted` for each of its files, but one deleted before (a soft delete) wrote only
 * `comment.deleted`, and the 0017 purge then removed its files. A file belongs to a comment by
 * its `attachment.created` (`after.commentId`) or by the comment's `comment.created`
 * (`after.attachmentIds`), which links files uploaded before the comment was sent.
 */
async function goneWithTheirComment(db: Db, attachmentIds: string[]): Promise<Set<string>> {
  if (attachmentIds.length === 0) return new Set();
  const rows = await queryRows<{ id: string }>(
    db,
    sql`SELECT DISTINCT f.entity_id AS id
        FROM events f CROSS JOIN events d
        WHERE d.type = 'comment.deleted' AND f.entity_id IN (${sql.join(
          attachmentIds.map((id) => sql`${id}`),
          sql`, `,
        )})
          AND (
            (f.type = 'attachment.created'
              AND d.entity_id = (f.payload#>>'{after,commentId}'))
            OR EXISTS (SELECT 1 FROM events c
                       WHERE c.type = 'comment.created' AND c.entity_id = d.entity_id
                         AND ((c.payload#>'{after,attachmentIds}') @> to_jsonb(f.entity_id::text))))`,
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * Entities with history but no row and no deletion event. A comment or file also counts as
 * deleted when its task has a `task.deleted` event (deleting a task takes them with it), and a
 * file when its comment has a `comment.deleted` one (see `goneWithTheirComment`).
 */
async function eventsOfVanishedRows(db: Db): Promise<IntegrityProblem[]> {
  const problems: IntegrityProblem[] = [];
  for (const { entityType, table, deletedEvent } of DELETABLE_ENTITIES) {
    const rows = await queryRows<{ companyId: string; entityId: string }>(
      db,
      sql`SELECT DISTINCT e.company_id AS "companyId", e.entity_id AS "entityId"
          FROM events e
          LEFT JOIN ${sql.identifier(table)} live ON live.id = e.entity_id
          WHERE e.entity_type = ${entityType} AND live.id IS NULL
            AND NOT EXISTS (SELECT 1 FROM events d
                            WHERE d.entity_id = e.entity_id AND d.type = ${deletedEvent})
            AND (e.task_id IS NULL OR NOT EXISTS (
                   SELECT 1 FROM events t
                   WHERE t.entity_id = e.task_id AND t.type = 'task.deleted'))
          ORDER BY e.company_id, e.entity_id`,
    );
    const excused =
      entityType === 'attachment'
        ? await goneWithTheirComment(
            db,
            rows.map((row) => row.entityId),
          )
        : new Set<string>();
    for (const row of rows) {
      if (excused.has(row.entityId)) continue;
      problems.push({
        check: 'event_entity_gone',
        companyId: row.companyId,
        detail: `${entityType} ${row.entityId} is gone, but no ${deletedEvent} event says so`,
      });
    }
  }
  return problems;
}

/** Every problem found, grouped by check. Reads only. */
export async function checkIntegrity(
  db: Db,
  options: { filesDir: string },
): Promise<IntegrityProblem[]> {
  const filesDir = resolve(options.filesDir);
  return [
    ...(await brokenExternalRefs(db)),
    ...(await brokenNotificationRefs(db)),
    ...(await filesAndRows(db, filesDir)),
    ...(await countersBehind(db)),
    ...(await eventsOfVanishedRows(db)),
  ];
}

/** The report a person reads: one line per problem, or one line saying all is well. */
export function formatReport(problems: IntegrityProblem[]): string {
  if (problems.length === 0) return 'Integrity check: no problems found.';
  const lines = problems.map((problem) => {
    const company = problem.companyId === null ? '' : ` [company ${problem.companyId}]`;
    return `${problem.check}${company}: ${problem.detail}`;
  });
  return [`Integrity check: ${problems.length} problem(s) found.`, ...lines].join('\n');
}

// CLI: pnpm db:check
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required, like postgresql://user:password@host:5432/rr');
    process.exit(1);
  }
  const db = createDb(url);
  try {
    const problems = await checkIntegrity(db, {
      filesDir: process.env.RR_FILES_DIR ?? '.data/files',
    });
    console.log(formatReport(problems));
    process.exitCode = problems.length === 0 ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  } finally {
    await db.$client.end();
  }
}
