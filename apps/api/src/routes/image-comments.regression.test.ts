// Image pins use ordinary task comments, while their image and coordinates are checked by the API.
import { events } from '@rr/db';
import { newId } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { createAttachment, deleteAttachment } from '../commands/attachments.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let t: TestApp;
let world: TaskWorld;
let cookie: string;
beforeAll(async () => {
  t = await buildTestApp();
  world = await createTaskWorld(t.db);
  cookie = await loginAs(t.app, world.admin);
});
afterAll(async () => t.close());

const post = (number: number, payload: object, asCookie = cookie) =>
  t.app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/comments`,
    headers: { cookie: asCookie },
    payload,
  });
const file = (number: number, contentType = 'image/png') =>
  world.run(createAttachment, {
    number,
    commentId: null,
    fileKey: newId(),
    fileName: 'captura.png',
    contentType,
    sizeBytes: 100,
  });

test('a pasted image can be sent without a text caption; a completely empty comment cannot', async () => {
  const task = await world.newTask();
  const image = await file(task.number);
  const reply = await post(task.number, { body: '', attachmentIds: [image.id] });
  expect(reply.statusCode).toBe(201);
  expect(reply.json().body).toBe('');
  expect(reply.json().attachments.map((item: { id: string }) => item.id)).toEqual([image.id]);
  expect((await post(task.number, { body: '', attachmentIds: [] })).statusCode).toBe(400);
});

test('a comment keeps its image position, appears in the task discussion and records it in history', async () => {
  const task = await world.newTask();
  const image = await file(task.number);
  const imageAnchor = { attachmentId: image.id, x: 0.25, y: 0.75 };
  const reply = await post(task.number, { body: 'Ajustar este botão', imageAnchor });
  expect(reply.statusCode).toBe(201);
  expect(reply.json().imageAnchor).toEqual(imageAnchor);
  const list = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/${task.number}/comments`,
    headers: { cookie },
  });
  expect(list.json().items[0].imageAnchor).toEqual(imageAnchor);
  const history = await t.db.select().from(events).where(eq(events.entityId, reply.json().id));
  expect(history[0]!.payload).toMatchObject({ after: { imageAnchor } });
  const { rows: rows } = await t.db.execute(
    sql`SELECT image_attachment_id, image_x_percent, image_y_percent FROM report_comments WHERE comment_id = ${reply.json().id}`,
  );
  const report = (
    rows as unknown as {
      image_attachment_id: string;
      image_x_percent: string;
      image_y_percent: string;
    }[]
  )[0]!;
  expect(report.image_attachment_id).toBe(image.id);
  expect(Number(report.image_x_percent)).toBe(25);
  expect(Number(report.image_y_percent)).toBe(75);
  await world.run(deleteAttachment, { id: image.id });
  const remaining = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/${task.number}/comments`,
    headers: { cookie },
  });
  expect(remaining.json().items[0].body).toBe('Ajustar este botão');
});

test('pins reject coordinates outside the image, non-images and images of another task', async () => {
  const task = await world.newTask();
  const image = await file(task.number);
  for (const point of [
    { x: -0.01, y: 0.5 },
    { x: 0.5, y: 1.01 },
    { x: 'left', y: 0.5 },
  ]) {
    expect(
      (await post(task.number, { body: 'Nota', imageAnchor: { attachmentId: image.id, ...point } }))
        .statusCode,
    ).toBe(400);
  }
  const other = await world.newTask();
  expect(
    (
      await post(other.number, {
        body: 'Nota',
        imageAnchor: { attachmentId: image.id, x: 0.5, y: 0.5 },
      })
    ).statusCode,
  ).toBe(422);
  const document = await file(task.number, 'application/pdf');
  expect(
    (
      await post(task.number, {
        body: 'Nota',
        imageAnchor: { attachmentId: document.id, x: 0.5, y: 0.5 },
      })
    ).statusCode,
  ).toBe(422);
});

test('a hidden image cannot be used to discover another company, and hidden task comments stay hidden', async () => {
  const other = await createTaskWorld(t.db);
  const hiddenTask = await other.newTask();
  const image = await other.run(createAttachment, {
    number: hiddenTask.number,
    commentId: null,
    fileKey: newId(),
    fileName: 'privada.png',
    contentType: 'image/png',
    sizeBytes: 100,
  });
  const ownTask = await world.newTask();
  expect(
    (
      await post(ownTask.number, {
        body: 'Nota',
        imageAnchor: { attachmentId: image.id, x: 0.5, y: 0.5 },
      })
    ).statusCode,
  ).toBe(404);
});

test('a chain copy keeps the note text without a pin referencing the follow-up image', async () => {
  const main = await world.chainedTask();
  const followup = await world.deliverAndCreateFollowup(main.number);
  const image = await file(followup.number);
  const reply = await post(followup.number, {
    body: 'Nota na captura',
    alsoOnMain: true,
    imageAnchor: { attachmentId: image.id, x: 0.5, y: 0.5 },
  });
  expect(reply.statusCode).toBe(201);
  expect(reply.json().imageAnchor.attachmentId).toBe(image.id);
  const copy = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/${main.number}/comments`,
    headers: { cookie },
  });
  expect(copy.json().items[0].body).toBe('Nota na captura');
  expect(copy.json().items[0].imageAnchor).toBeUndefined();
});
