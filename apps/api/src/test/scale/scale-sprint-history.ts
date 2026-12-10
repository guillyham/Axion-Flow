// Gives the running sprint of a scale company the history a busy sprint gathers (owner's report,
// 2026-12-10: Capacidade and the Gráficos do sprint of sprints like 161, thousands of tasks after a
// Runrun.it import, were slow). The scale generator (scale-data.ts) writes one creation and at
// most one move per task; a real sprint's tasks go back and forth between columns, have their
// estimates changed, and their descriptions saved again and again (each autosave is a
// `task.updated` carrying the whole description before and after), and many came from Runrun.it
// (`task.imported`, with its real dates on the row). Those are the events the charts read.
//
// Raw SQL on top of the scale generator, like it: the commands are not what is tested. Picks come
// from md5 of the task ids, never random(), so every run gets the same history. Only for
// throwaway databases.
import type { Db } from '@rr/db';

/** The sprint board to fill: its id and its columns' ids, as the scale world gives them. */
export type SprintBoard = {
  id: string;
  stageIds: { backlog: string; doing: string; review: string; delivered: string };
};

/** How many events of each kind were added, for the report. */
export type SprintHistoryCounts = {
  moves: number;
  descriptionSaves: number;
  estimateChanges: number;
  imported: number;
};

/** A number from 0 to `below` - 1, picked from the task id and a salt. */
const pick = (salt: string, below: number) =>
  `(('x' || substr(md5(t.id || '${salt}'), 1, 8))::bit(32)::int & 2147483647) % ${below}`;

/** About 2.6 KB of text that does not compress to nothing, different for every seed. */
const descriptionText = (seed: string) =>
  `'<p>' || (SELECT string_agg(md5(${seed} || ':' || k), ' ') FROM generate_series(1, 80) AS k) || '</p>'`;

export async function giveSprintHistory(
  db: Db,
  companyId: string,
  board: SprintBoard,
): Promise<SprintHistoryCounts> {
  const client = db.$client;
  const insertEvents = async (select: string, values: unknown[] = []) => {
    const result = await client.query(
      `INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id,
                           payload, occurred_at, dispatched_at)
       SELECT upper(substr(md5(type || ':' || entity_id || ':' || k), 1, 26)), $1, type, 'task',
              entity_id, 'user', actor_id, payload, occurred_at, occurred_at
       FROM (${select}) AS history ORDER BY occurred_at`,
      [companyId, board.id, ...values],
    );
    return result.rowCount ?? 0;
  };

  // Back and forth: up to three moves between Em andamento and Revisão before the task reached
  // the column it is in now, dated between its creation and that last move.
  const moves = await insertEvents(
    `SELECT 'task.moved' AS type, t.id AS entity_id, t.created_by AS actor_id, k,
            t.created_at + (t.entered_stage_at - t.created_at) * (k / 5.0) AS occurred_at,
            jsonb_build_object(
              'fromStageId', CASE WHEN k = 1 THEN $3 WHEN k % 2 = 0 THEN $4 ELSE $5 END,
              'toStageId', CASE WHEN k % 2 = 1 THEN $4 ELSE $5 END,
              'fromPosition', t.position, 'toPosition', t.position) AS payload
     FROM tasks t, generate_series(1, 3) AS k
     WHERE t.board_id = $2 AND t.stage_id <> $3 AND k <= ${pick('moves', 4)}`,
    [board.stageIds.backlog, board.stageIds.doing, board.stageIds.review],
  );

  // Descriptions saved up to six times each, the whole text before and after every time.
  const descriptionSaves = await insertEvents(
    `SELECT 'task.updated' AS type, t.id AS entity_id, t.created_by AS actor_id, k,
            t.created_at + (greatest(t.entered_stage_at, t.created_at + interval '1 hour')
                            - t.created_at) * (k / 7.0) AS occurred_at,
            jsonb_build_object(
              'before', jsonb_build_object('description', ${descriptionText(`t.id || (k - 1)`)}),
              'after', jsonb_build_object('description', ${descriptionText(`t.id || k`)})) AS payload
     FROM tasks t, generate_series(1, 6) AS k
     WHERE t.board_id = $2 AND k <= ${pick('saves', 7)}`,
  );

  // One task in three had its estimate changed once, from another value to the one it has now.
  const estimateChanges = await insertEvents(
    `SELECT 'task.updated' AS type, t.id AS entity_id, t.created_by AS actor_id, 0 AS k,
            t.created_at + interval '30 minutes' AS occurred_at,
            jsonb_build_object(
              'before', jsonb_build_object('estimateMinutes',
                CASE WHEN t.estimate_minutes IS NULL THEN 240 END),
              'after', jsonb_build_object('estimateMinutes', t.estimate_minutes)) AS payload
     FROM tasks t
     WHERE t.board_id = $2 AND ${pick('estimate', 3)} = 0`,
  );

  const imported = await addImportedTasks(db, companyId, board);
  await client.query('VACUUM (ANALYZE) events, tasks, task_assignees');
  return { moves, descriptionSaves, estimateChanges, imported };
}

/**
 * A third more tasks, brought by the Runrun.it import: each a copy of one of the board's tasks
 * (same column, estimate and people) with a number of its own, Runrun.it's start and close dates
 * on its row, and a `task.imported` that wrote it, dated when the import ran. Events are
 * permanent (a trigger refuses changes), so the imported tasks are new rows, not rewritten ones.
 */
async function addImportedTasks(db: Db, companyId: string, board: SprintBoard): Promise<number> {
  const client = db.$client;
  await client.query(
    `CREATE TEMP TABLE sim_imported AS
     SELECT t.id AS source_id,
            upper(substr(md5('imported:' || t.id), 1, 26)) AS id,
            (SELECT max(number) FROM tasks) + row_number() OVER (ORDER BY t.number) AS number,
            t.created_at - interval '20 days' AS created_at,
            (SELECT max(occurred_at) FROM events WHERE entity_id = t.id) + interval '1 hour'
              AS imported_at
     FROM tasks t
     WHERE t.board_id = $1 AND ${pick('imported', 3)} = 0`,
    [board.id],
  );
  const inserted = await client.query(
    `INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, project_id, type_id,
                        position, entered_stage_at, desired_due_at, is_urgent, created_by,
                        description, estimate_minutes, runrunit_started_at, runrunit_closed_at,
                        created_at, updated_at)
     SELECT i.id, $1, i.number, t.title, t.board_id, t.stage_id, t.project_id, t.type_id,
            t.position || 'i', i.imported_at, t.desired_due_at, t.is_urgent, t.created_by,
            t.description, t.estimate_minutes, i.created_at + interval '2 days',
            CASE WHEN t.stage_id = $2 THEN t.entered_stage_at END, i.created_at, i.imported_at
     FROM sim_imported i JOIN tasks t ON t.id = i.source_id`,
    [companyId, board.stageIds.delivered],
  );
  await client.query(
    `INSERT INTO task_assignees (task_id, user_id, position, created_at)
     SELECT i.id, a.user_id, a.position, i.imported_at
     FROM sim_imported i JOIN task_assignees a ON a.task_id = i.source_id`,
  );
  await client.query(
    `INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id,
                         payload, occurred_at, dispatched_at)
     SELECT upper(substr(md5('task.imported:' || t.id), 1, 26)), $1, 'task.imported', 'task',
            t.id, 'user', t.created_by,
            jsonb_build_object('source', 'runrunit', 'externalId', t.number::text, 'before', null,
              'after', jsonb_build_object(
                'number', t.number, 'boardId', t.board_id, 'stageId', t.stage_id,
                'position', t.position, 'isClosed', t.stage_id = $2, 'createdBy', t.created_by,
                'title', t.title, 'projectId', t.project_id, 'typeId', t.type_id,
                'desiredStartAt', null, 'desiredDueAt', null, 'isUrgent', t.is_urgent,
                'description', t.description, 'estimateMinutes', t.estimate_minutes,
                'isOngoing', false, 'assigneeIds', '[]'::jsonb,
                'createdAt', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'runrunitStartedAt', null, 'runrunitClosedAt', null)),
            i.imported_at, i.imported_at
     FROM sim_imported i JOIN tasks t ON t.id = i.id
     ORDER BY i.imported_at`,
    [companyId, board.stageIds.delivered],
  );
  await client.query(
    `UPDATE task_counters SET last_number = (SELECT max(number) FROM tasks) WHERE company_id = $1`,
    [companyId],
  );
  await client.query('DROP TABLE sim_imported');
  return inserted.rowCount ?? 0;
}
