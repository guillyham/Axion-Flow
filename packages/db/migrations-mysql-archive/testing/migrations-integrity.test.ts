// Migration 0017 (integrity, spec §28) against a database at 0016 that holds soft-deleted rows, as
// a real installation would: they are removed with what hangs off them, links to them are cut,
// numbers stay taken, and live rows are untouched. Then the new constraints, straight in SQL:
// what belongs to a task goes with it, what is still in use cannot be deleted, and the CHECKs
// refuse what the code never writes. Raw SQL is the allowed exception here: it builds the old
// database, and it shows the database enforces the rules even without the commands.
import { newId } from '@rr/shared';
import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  user: newId(),
  board: newId(),
  stage: newId(),
  type: newId(),
  live: newId(),
  deleted: newId(),
  followup: newId(),
  item: newId(),
  commentOnDeleted: newId(),
  copyOnLive: newId(),
  deletedCommentOnLive: newId(),
  fileOnDeleted: newId(),
  fileOnDeletedComment: newId(),
  deletedFileOnLive: newId(),
  liveFile: newId(),
  liveComment: newId(),
  tag: newId(),
};

const now = sql`'2026-11-28 12:00:00.000'`;

/** A task row at schema 0016. */
const taskRow = (
  id: string,
  number: number,
  extra: { deletedAt?: SQL; mainTaskId?: string; createdFromTaskId?: string } = {},
) =>
  sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, main_task_id,
        created_from_task_id, deleted_at, created_at, updated_at)
      VALUES (${id}, ${ids.company}, ${number}, ${`Tarefa ${number}`}, ${ids.board}, ${ids.stage},
        ${`a${number}`}, ${extra.mainTaskId ?? null}, ${extra.createdFromTaskId ?? null},
        ${extra.deletedAt ?? null}, ${now}, ${now})`;

const commentRow = (id: string, taskId: string, deletedAt: SQL | null, copyOf?: string) =>
  sql`INSERT INTO task_comments (id, company_id, task_id, author_id, body, mentions,
        copy_of_comment_id, created_at, deleted_at)
      VALUES (${id}, ${ids.company}, ${taskId}, ${ids.user}, 'Texto', '[]', ${copyOf ?? null},
        ${now}, ${deletedAt})`;

const fileRow = (id: string, taskId: string, commentId: string | null, deletedAt: SQL | null) =>
  sql`INSERT INTO attachments (id, company_id, task_id, comment_id, file_key, file_name,
        content_type, size_bytes, uploaded_by, created_at, deleted_at)
      VALUES (${id}, ${ids.company}, ${taskId}, ${commentId}, ${newId()}, 'a.png', 'image/png', 10,
        ${ids.user}, ${now}, ${deletedAt})`;

/**
 * At 0016: a live task #1 (created from #2) with a follow-up item whose task #3 has #2 as main…
 * #2 is soft-deleted, with a comment (copied to #1), files, an assignee, a tag, a chain item, a
 * notification and an external ref. #1 also has a soft-deleted comment and a soft-deleted file.
 */
async function populateSchema0016(): Promise<void> {
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, email, name, role, is_active, locale, created_at, updated_at)
        VALUES (${ids.user}, ${ids.company}, 'ana@acme.test', 'Ana', 'admin', true, 'pt-BR', ${now}, ${now})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Produto', ${now}, ${now})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, created_at, updated_at)
        VALUES (${ids.stage}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, ${now}, ${now})`,
    sql`INSERT INTO task_types (id, company_id, name, is_chainable, created_at, updated_at)
        VALUES (${ids.type}, ${ids.company}, 'Revisão', true, ${now}, ${now})`,
    taskRow(ids.deleted, 2, { deletedAt: now }),
    taskRow(ids.live, 1, { createdFromTaskId: ids.deleted }),
    taskRow(ids.followup, 3, { mainTaskId: ids.deleted }),
    sql`INSERT INTO task_followups (id, company_id, task_id, round, position, type_id, created_task_id, created_at)
        VALUES (${ids.item}, ${ids.company}, ${ids.deleted}, 1, 0, ${ids.type}, ${ids.followup}, ${now})`,
    commentRow(ids.commentOnDeleted, ids.deleted, null),
    commentRow(ids.copyOnLive, ids.live, null, ids.commentOnDeleted),
    commentRow(ids.deletedCommentOnLive, ids.live, now),
    commentRow(ids.liveComment, ids.live, null),
    fileRow(ids.fileOnDeleted, ids.deleted, ids.commentOnDeleted, null),
    fileRow(ids.fileOnDeletedComment, ids.live, ids.deletedCommentOnLive, null),
    fileRow(ids.deletedFileOnLive, ids.live, null, now),
    fileRow(ids.liveFile, ids.live, ids.liveComment, null),
    sql`INSERT INTO task_assignees (task_id, user_id, position, created_at)
        VALUES (${ids.deleted}, ${ids.user}, 0, ${now}), (${ids.live}, ${ids.user}, 0, ${now})`,
    sql`INSERT INTO tags (id, company_id, name, created_at, updated_at)
        VALUES (${ids.tag}, ${ids.company}, 'Urgente', ${now}, ${now})`,
    sql`INSERT INTO task_tags (task_id, tag_id, created_at) VALUES (${ids.deleted}, ${ids.tag}, ${now})`,
    sql`INSERT INTO notifications (id, company_id, user_id, kind, task_id, event_id, data, created_at)
        VALUES (${newId()}, ${ids.company}, ${ids.user}, 'assigned', ${ids.deleted}, ${newId()}, '{}', ${now}),
               (${newId()}, ${ids.company}, ${ids.user}, 'comment', ${ids.live}, ${newId()},
                ${JSON.stringify({ commentId: ids.deletedCommentOnLive })}, ${now})`,
    sql`INSERT INTO external_refs (id, company_id, source, entity_type, external_id, internal_id, created_at, updated_at)
        VALUES (${newId()}, ${ids.company}, 'runrunit', 'task', '2', ${ids.deleted}, ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

const count = async (query: SQL) => (await queryRows<{ n: number }>(db, query))[0]!.n;

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration('0016_board_favourites'));
  await populateSchema0016();
  await runMigrations(db);
});

afterAll(async () => {
  await drop();
});

describe('migration 0017 on a populated database', () => {
  test('a soft-deleted task is removed with everything that hung off it; its number stays taken', async () => {
    expect(await count(sql`SELECT COUNT(*) AS n FROM tasks WHERE id = ${ids.deleted}`)).toBe(0);
    for (const table of ['task_assignees', 'task_tags', 'task_followups', 'notifications']) {
      const n = await count(
        sql`SELECT COUNT(*) AS n FROM ${sql.identifier(table)} WHERE task_id = ${ids.deleted}`,
      );
      expect([table, n]).toEqual([table, 0]);
    }
    expect(await count(sql`SELECT COUNT(*) AS n FROM external_refs`)).toBe(0);
    const recorded = await queryRows(
      db,
      sql`SELECT number, title FROM deleted_tasks WHERE task_id = ${ids.deleted}`,
    );
    expect(recorded).toEqual([{ number: 2, title: 'Tarefa 2' }]);
  });

  test('links to the deleted task are cut; the created-from number stays as plain text', async () => {
    const [live] = await queryRows(
      db,
      sql`SELECT created_from_task_id, created_from_task_number FROM tasks WHERE id = ${ids.live}`,
    );
    expect(live).toEqual({ created_from_task_id: null, created_from_task_number: 2 });
    const [followup] = await queryRows(
      db,
      sql`SELECT main_task_id FROM tasks WHERE id = ${ids.followup}`,
    );
    expect(followup).toEqual({ main_task_id: null });
    const [copy] = await queryRows(
      db,
      sql`SELECT copy_of_comment_id FROM task_comments WHERE id = ${ids.copyOnLive}`,
    );
    expect(copy).toEqual({ copy_of_comment_id: null });
  });

  test('soft-deleted comments and files go, with the files and notifications of those comments', async () => {
    const comments = await queryRows<{ id: string }>(
      db,
      sql`SELECT id FROM task_comments ORDER BY id`,
    );
    expect(comments.map((row) => row.id).sort()).toEqual([ids.copyOnLive, ids.liveComment].sort());
    const files = await queryRows<{ id: string }>(db, sql`SELECT id FROM attachments`);
    expect(files.map((row) => row.id)).toEqual([ids.liveFile]);
    expect(await count(sql`SELECT COUNT(*) AS n FROM notifications`)).toBe(0);
  });

  test('live rows are untouched', async () => {
    expect(await count(sql`SELECT COUNT(*) AS n FROM tasks`)).toBe(2);
    expect(
      await count(sql`SELECT COUNT(*) AS n FROM task_assignees WHERE task_id = ${ids.live}`),
    ).toBe(1);
  });
});

describe('the constraints, straight in SQL', () => {
  test('deleting a task row takes what belongs to it and cuts the links to it', async () => {
    await db.execute(sql`DELETE FROM tasks WHERE id = ${ids.live}`);

    expect(await count(sql`SELECT COUNT(*) AS n FROM task_comments`)).toBe(0);
    expect(await count(sql`SELECT COUNT(*) AS n FROM attachments`)).toBe(0);
    expect(await count(sql`SELECT COUNT(*) AS n FROM task_assignees`)).toBe(0);
  });

  test('a stage, board or person still in use cannot be deleted', async () => {
    await db.execute(
      sql`INSERT INTO task_assignees (task_id, user_id, position, created_at)
          VALUES (${ids.followup}, ${ids.user}, 0, ${now})`,
    );
    for (const statement of [
      sql`DELETE FROM board_stages WHERE id = ${ids.stage}`,
      sql`DELETE FROM boards WHERE id = ${ids.board}`,
      sql`DELETE FROM users WHERE id = ${ids.user}`,
    ]) {
      await expect(db.execute(statement)).rejects.toMatchObject({
        cause: { code: 'ER_ROW_IS_REFERENCED_2' },
      });
    }
  });

  test('CHECK constraints refuse what the code never writes', async () => {
    const refused = [
      sql`UPDATE tasks SET number = 0 WHERE id = ${ids.followup}`,
      sql`UPDATE board_stages SET is_aborted = true WHERE id = ${ids.stage}`,
      sql`INSERT INTO task_assignees (task_id, user_id, position, created_at)
          VALUES (${ids.followup}, ${newId()}, -1, ${now})`,
      sql`INSERT INTO api_tokens (id, company_id, kind, user_id, name, token_hash, scopes, created_at, updated_at)
          VALUES (${newId()}, ${ids.company}, 'service', ${ids.user}, 'x', ${'0'.repeat(64)}, '[]', ${now}, ${now})`,
    ];
    for (const statement of refused) {
      await expect(db.execute(statement)).rejects.toMatchObject({
        cause: { code: 'ER_CHECK_CONSTRAINT_VIOLATED' },
      });
    }
  });
});
