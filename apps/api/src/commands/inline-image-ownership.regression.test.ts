// Inline images follow the description into new tasks and clones, with task-local backing files.
import { attachments, tasks } from '@rr/db';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { buildTestApp, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { createAttachment } from './attachments.js';
import { cloneTask } from './clone.js';
import { updateTask } from './tasks.js';

let t: TestApp;
let world: TaskWorld;
beforeAll(async () => {
  t = await buildTestApp();
  world = await createTaskWorld(t.db);
});
afterAll(async () => t.close());

async function sourceImage() {
  const task = await world.newTask();
  const image = await world.run(createAttachment, {
    number: task.number,
    commentId: null,
    fileKey: newId(),
    fileName: 'inline.png',
    contentType: 'image/png',
    sizeBytes: 100,
  });
  const html = `<p>Antes</p><img data-attachment-id="${image.id}" src="/api/v1/attachments/${image.id}/download" alt="inline"><p>Depois</p>`;
  await world.run(updateTask, { number: task.number, changes: { description: html } });
  return { task, image, html };
}

test('creating from an existing description copies its inline file to the new task', async () => {
  const { image, html } = await sourceImage();
  const created = await world.newTask({ description: html });
  const files = await t.db.select().from(attachments).where(eq(attachments.taskId, created.id));
  expect(files).toHaveLength(1);
  expect(files[0]!.id).not.toBe(image.id);
  expect(files[0]!.fileKey).toBe(image.fileKey);
  const [saved] = await t.db.select().from(tasks).where(eq(tasks.id, created.id));
  expect(saved!.description).toContain(`data-attachment-id="${files[0]!.id}"`);
});

test.each([false, true])(
  'cloning description preserves inline images with copy.attachments=%s',
  async (copyAll) => {
    const { task, image } = await sourceImage();
    const clone = await world.run(cloneTask, {
      number: task.number,
      boardId: world.boardId,
      stageId: world.backlogId,
      copy: { description: true, attachments: copyAll },
    });
    const files = await t.db.select().from(attachments).where(eq(attachments.taskId, clone.id));
    expect(files).toHaveLength(1);
    expect(files[0]!.id).not.toBe(image.id);
    expect(clone.description).toContain(`data-attachment-id="${files[0]!.id}"`);
  },
);

test('a hidden attachment reference cannot be embedded into a visible task', async () => {
  const { html } = await sourceImage();
  const other = await createTaskWorld(t.db);
  await expect(other.newTask({ description: html })).rejects.toMatchObject({ code: 'not_found' });
});
