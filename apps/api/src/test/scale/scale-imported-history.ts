// Gives one person of a scale company the shape a Runrun.it import leaves (owner's report,
// 2026-12-09): years of delivered tasks assigned to them, created by them and followed by them,
// and only a handful still open. Eu's lists ask for the open ones, so this is the shape that shows
// whether they read the person's whole history to find them.
//
// Raw SQL on top of the scale generator (scale-data.ts), like it: the commands are not what is
// tested. Picks are derived from the task ids with md5, never random(), so every run gets the
// same tasks.
import type { Db } from '@rr/db';

/** How many tasks of each kind the person ends with. */
export type HistoryShape = {
  deliveredAssigned: number;
  openAssigned: number;
  deliveredCreated: number;
  openCreated: number;
  deliveredFollowed: number;
  openFollowed: number;
};

/** A person's Eu counts as they stand after the history is given, read straight from the tables. */
export type PersonTaskCounts = { assignedOpen: number; createdOpen: number; followedOpen: number };

/**
 * The person's tasks become `shape`, all on boards they see: their assignments and follows are
 * replaced, and the tasks they had created are handed to `otherCreatorId`. Then the tables are
 * vacuumed and analyzed, as autovacuum does on a server after an import.
 */
export async function giveImportedHistory(
  db: Db,
  person: { id: string; companyId: string; seesEveryBoard: boolean },
  otherCreatorId: string,
  shape: HistoryShape,
): Promise<PersonTaskCounts> {
  const client = db.$client;
  await client.query(`DELETE FROM task_assignees WHERE user_id = $1`, [person.id]);
  await client.query(`DELETE FROM task_followers WHERE user_id = $1`, [person.id]);
  await client.query(`UPDATE tasks SET created_by = $2 WHERE created_by = $1`, [
    person.id,
    otherCreatorId,
  ]);
  await client.query(`DROP TABLE IF EXISTS pg_temp.history_picks`);
  await client.query(
    `CREATE TEMP TABLE history_picks AS
     WITH seen_boards AS (
       SELECT id FROM boards
       WHERE company_id = $2
         AND ($3
              OR id IN (SELECT board_id FROM board_members WHERE user_id = $1)
              OR id IN (SELECT board_teams.board_id FROM board_teams
                        JOIN team_members ON team_members.team_id = board_teams.team_id
                        WHERE team_members.user_id = $1))
     )
     SELECT tasks.id, board_stages.time_behaviour = 'done' AS is_delivered,
            md5(tasks.id || 'assigned') AS assigned_order,
            md5(tasks.id || 'created') AS created_order,
            md5(tasks.id || 'followed') AS followed_order
     FROM tasks JOIN board_stages ON board_stages.id = tasks.stage_id
     WHERE tasks.board_id IN (SELECT id FROM seen_boards)`,
    [person.id, person.companyId, person.seesEveryBoard],
  );
  const pick = (order: string, isDelivered: boolean, count: number) =>
    `(SELECT id FROM history_picks WHERE is_delivered = ${isDelivered}
      ORDER BY ${order} LIMIT ${Math.trunc(count)})`;

  await client.query(
    `INSERT INTO task_assignees (task_id, user_id, position, created_at)
     SELECT picked.id, $1,
            coalesce((SELECT max(position) + 1 FROM task_assignees WHERE task_id = picked.id), 0),
            now()
     FROM (${pick('assigned_order', true, shape.deliveredAssigned)}
           UNION ALL ${pick('assigned_order', false, shape.openAssigned)}) AS picked`,
    [person.id],
  );
  await client.query(
    `UPDATE tasks SET created_by = $1
     WHERE id IN (${pick('created_order', true, shape.deliveredCreated)}
                  UNION ALL ${pick('created_order', false, shape.openCreated)})`,
    [person.id],
  );
  await client.query(
    `INSERT INTO task_followers (task_id, user_id, created_at)
     SELECT picked.id, $1, now()
     FROM (${pick('followed_order', true, shape.deliveredFollowed)}
           UNION ALL ${pick('followed_order', false, shape.openFollowed)}) AS picked
     ON CONFLICT DO NOTHING`,
    [person.id],
  );
  await client.query(`DROP TABLE pg_temp.history_picks`);
  await client.query(`VACUUM (ANALYZE) tasks, task_assignees, task_followers`);
  return openCountsOf(db, person.id);
}

/** The person's open tasks of each Eu sub-tab, counted without any visibility rule. */
async function openCountsOf(db: Db, personId: string): Promise<PersonTaskCounts> {
  const { rows } = await db.$client.query<Record<keyof PersonTaskCounts, string>>(
    `WITH open_tasks AS (
       SELECT tasks.id, tasks.created_by FROM tasks
       JOIN board_stages ON board_stages.id = tasks.stage_id
       WHERE board_stages.time_behaviour <> 'done'
     )
     SELECT
       (SELECT count(*) FROM task_assignees WHERE user_id = $1
          AND task_id IN (SELECT id FROM open_tasks)) AS "assignedOpen",
       (SELECT count(*) FROM open_tasks WHERE created_by = $1) AS "createdOpen",
       (SELECT count(*) FROM task_followers WHERE user_id = $1
          AND task_id IN (SELECT id FROM open_tasks)) AS "followedOpen"`,
    [personId],
  );
  const counts = rows[0]!;
  return {
    assignedOpen: Number(counts.assignedOpen),
    createdOpen: Number(counts.createdOpen),
    followedOpen: Number(counts.followedOpen),
  };
}
