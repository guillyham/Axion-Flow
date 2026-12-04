// Regression: text saved before the cleaning in @rr/shared text.ts existed (or by an earlier
// import) may hold decomposed accents, control characters and zero-width characters.
// `pnpm db:clean-text` must clean it through commands, with events, and change nothing the
// second time.
import { boards, events, tags, tasks, taskComments, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { createBoard } from '../commands/boards.js';
import { createTask } from '../commands/tasks.js';
import { as, createTestProject, seedCompany, type TestUser } from '../test/helpers.js';
import { cleanStoredText } from './clean-stored-text.js';

let db: Db;
let drop: () => Promise<void>;
let admin: TestUser;
let companyId: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
});

afterEach(async () => {
  await drop();
});

const decomposed = 'Geração'.normalize('NFD');

/** A board and a task, then their text overwritten as an old version could have left it. */
async function storeDirtyText() {
  const { result } = await executeCommand(db, as(admin), createBoard, { name: 'Fiscal' });
  const { board } = result;
  const { result: task } = await executeCommand(db, as(admin), createTask, {
    boardId: board.id,
    projectId: await createTestProject(db, admin),
    title: 'Nota',
  });
  await db
    .update(boards)
    .set({ name: `\uFEFF${decomposed} 🧾 ` })
    .where(eq(boards.id, board.id));
  await db
    .update(tasks)
    .set({ title: `${decomposed}\u0007 de NF-e\u200B`, description: `<p>${decomposed}\u0007</p>` })
    .where(eq(tasks.id, task.id));
  const commentId = newId();
  await db.insert(taskComments).values({
    id: commentId,
    companyId,
    taskId: task.id,
    authorId: admin.id,
    mentions: [],
    body: `Olá\r\n${decomposed} 👍🏽`,
  });
  return { boardId: board.id, taskId: task.id, commentId };
}

const countEvents = async () => (await db.select({ id: events.id }).from(events)).length;

async function eventsOf(entityId: string, type: string) {
  return db
    .select({ payload: events.payload, actorType: events.actorType })
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)));
}

test('stored text is cleaned, each change with its usual event as the system', async () => {
  const { boardId, taskId, commentId } = await storeDirtyText();

  const report = await cleanStoredText(db, companyId);

  expect(report.boards!.cleaned).toBe(1);
  const [board] = await db.select().from(boards).where(eq(boards.id, boardId));
  expect(board!.name).toBe('Geração 🧾');
  expect(await eventsOf(boardId, 'board.updated')).toEqual([
    {
      actorType: 'system',
      payload: { before: { name: `\uFEFF${decomposed} 🧾 ` }, after: { name: 'Geração 🧾' } },
    },
  ]);

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  expect(task!.title).toBe('Geração de NF-e');
  expect(task!.description).toBe('<p>Geração</p>');
  expect(await eventsOf(taskId, 'task.updated')).toHaveLength(1);

  const [comment] = await db.select().from(taskComments).where(eq(taskComments.id, commentId));
  expect(comment!.body).toBe('Olá\nGeração 👍🏽');
  expect((await eventsOf(commentId, 'comment.edited'))[0]!.payload).toMatchObject({ taskId });
});

test('a second run changes nothing and writes no event', async () => {
  await storeDirtyText();
  await cleanStoredText(db, companyId);
  const before = await countEvents();

  const report = await cleanStoredText(db, companyId);

  for (const { cleaned } of Object.values(report)) expect(cleaned).toBe(0);
  expect(await countEvents()).toBe(before);
});

test('a name that would collide with another, or end up empty, is reported and left alone', async () => {
  await db.insert(tags).values([
    { id: newId(), companyId, name: 'Urgente' },
    // Spaces count in a NO PAD collation, so these are other names until they are trimmed.
    { id: newId(), companyId, name: '  Urgente' },
    { id: newId(), companyId, name: '   ' },
  ]);

  const report = await cleanStoredText(db, companyId);

  expect(report.tags!.cleaned).toBe(0);
  expect(report.tags!.problems).toHaveLength(2);
  expect(report.tags!.problems.join('\n')).toMatch(/taken by another row/);
  expect(report.tags!.problems.join('\n')).toMatch(/name would be empty/);
});

test('a cleaned name collision rolls back only its savepoint and the rest of the batch commits', async () => {
  await db.insert(tags).values([
    { companyId, name: 'Taken' },
    { companyId, name: ' Taken ' },
    { companyId, name: ' Good ' },
  ]);
  const report = await cleanStoredText(db, companyId);
  expect(report.tags?.problems).toHaveLength(1);
  expect(report.tags?.cleaned).toBe(1);
  const rows = await db.select({ name: tags.name }).from(tags).where(eq(tags.companyId, companyId));
  expect(rows.map((r) => r.name).sort()).toEqual([' Taken ', 'Good', 'Taken'].sort());
});
