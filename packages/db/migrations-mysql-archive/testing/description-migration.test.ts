// Migration 0011 turns the plain-text descriptions stored before the rich-text editor into HTML.
// It must give exactly what the API gives for the same text (plainTextToHtml), so an old
// description and one sent as plain text today look the same.
import { readFile } from 'node:fs/promises';
import { tasks } from '@rr/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { as, buildTestApp, seedCompany, type TestApp } from '../test/helpers.js';
import { createBoard } from './boards.js';
import { executeCommand } from './bus.js';
import { plainTextToHtml } from './description.js';
import { createTask } from './tasks.js';

const migration = new URL(
  '../../../../packages/db/migrations/0011_descriptions_as_html.sql',
  import.meta.url,
);

let t: TestApp;

beforeAll(async () => {
  t = await buildTestApp();
});

afterAll(async () => {
  await t.close();
});

test('0011 converts an older plain-text description exactly as the API converts plain text', async () => {
  const { admin } = await seedCompany(t.db);
  const { result: created } = await executeCommand(t.db, as(admin), createBoard, {
    name: 'Quadro',
  });
  const { result: task } = await executeCommand(t.db, as(admin), createTask, {
    boardId: created.board.id,
    title: 'Antiga',
  });
  const oldText = 'Primeira linha\r\nSegunda: 1 < 2 & 3 > 2\n\nção "aspas"';
  // As delivery 1 stored it, before descriptions were HTML.
  await t.db.update(tasks).set({ description: oldText }).where(eq(tasks.id, task.id));

  await t.db.execute(sql.raw(await readFile(migration, 'utf8')));

  const [row] = await t.db.select().from(tasks).where(eq(tasks.id, task.id));
  expect(row!.description).toBe(plainTextToHtml(oldText));
  expect(row!.description).toBe(
    '<p>Primeira linha</p><p>Segunda: 1 &lt; 2 &amp; 3 &gt; 2</p><p></p><p>ção "aspas"</p>',
  );
});
