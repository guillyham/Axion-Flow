// Finished descriptions must stay outside the expensive rule check, even on history-heavy boards.
import { tasks } from '@rr/db';
import { expect, test } from 'vitest';
import { buildTestApp, actorFor } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';
import { createColumnRule } from '../commands/column-rules.js';
import { boardBlockedCountQuery } from './board-blocked-count.js';

test('blocked counts inspect only the 120 open tasks, not 6,000 finished descriptions', async () => {
  const app = await buildTestApp();
  try {
    const world = await createTaskWorld(app.db);
    await world.run(createColumnRule, {
      boardId: world.boardId,
      stageId: world.doneId,
      requirement: { kind: 'description_text', text: 'Changelog' },
      taskTypeIds: null,
    });
    const description = '<p>' + 'Historical description '.repeat(100) + '</p>';
    for (let offset = 0; offset < 6120; offset += 50) {
      await app.db
        .insert(tasks)
        .values(
          Array.from({ length: Math.min(50, 6120 - offset) }, (_, i) => ({
            companyId: world.admin.companyId,
            number: offset + i + 1,
            title: 'Counter plan task',
            boardId: world.boardId,
            stageId: offset + i < 120 ? world.backlogId : world.doneId,
            position: `a${String(offset + i).padStart(8, '0')}`,
            description,
          })),
        )
        .catch((error: unknown) => {
          const cause = (error as { cause?: { code?: string; sqlMessage?: string } }).cause;
          throw new Error(`${cause?.code}: ${cause?.sqlMessage?.slice(0, 300)}`);
        });
    }
    const query = boardBlockedCountQuery(app.db, actorFor(world.admin), world.boardId);
    const start = performance.now();
    expect((await query)[0]!.count).toBe(120);
    const milliseconds = performance.now() - start;
    const built = query.toSQL();
    const { rows: rows } = await app.db.$client.query('EXPLAIN ANALYZE ' + built.sql, built.params);
    const plan = rows.map((row) => String(row['QUERY PLAN'])).join('\n');
    // PostgreSQL prints the function in a Filter, with actual loops on its parent plan node.
    const lines = plan.split('\n');
    const filterIndex = lines.findIndex((line) => line.includes('column_description_contains'));
    expect(filterIndex, plan).toBeGreaterThan(0);
    const checkLine = lines
      .slice(0, filterIndex)
      .reverse()
      .find((line) => /actual .*loops=/.test(line));
    expect(checkLine, plan).toBeDefined();
    const loops = Number(checkLine!.match(/loops=(\d+)/)?.[1]);
    expect(loops, plan).toBeGreaterThan(0);
    expect(loops, plan).toBeLessThanOrEqual(120);
    expect(plan).not.toContain('Seq Scan on tasks');
    console.info('Blocked counter benchmark', {
      open: 120,
      finished: 6000,
      descriptionChecks: loops,
      milliseconds: Math.round(milliseconds),
    });
  } finally {
    await app.close();
  }
}, 30000);
