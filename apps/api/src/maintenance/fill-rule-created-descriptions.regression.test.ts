// Repair for bug 2026-12-10: tasks a board rule created on another board before the fix came out
// without their source's description. `pnpm db:fill-rule-descriptions` finds them (dry run: task
// numbers only) and, with --apply, fills each one from its source through a command, with the
// event the task's Registro shows. It never touches a description someone wrote since, and
// running it again changes nothing.
//
// Each task here is made as the bug left them: the rule runs (fixed, it copies the description),
// then the copy is taken away again as the rule's code before the fix left it, with no event.
import { attachments, events, tasks } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  createCrossBoardWorld,
  descriptionWithImage,
  type CrossBoardTask,
  type CrossBoardWorld,
} from '../test/cross-board-fixtures.js';
import { fillRuleCreatedDescriptions } from './fill-rule-created-descriptions.js';

let world: CrossBoardWorld;
let companyId: string;
/** Before every task the tests make: the repair's `since` for "everything". */
let since: Date;

beforeEach(async () => {
  world = await createCrossBoardWorld();
  companyId = world.admin.companyId;
  since = new Date(world.t.clock.now().getTime() - 60_000);
});
afterEach(async () => world?.close());

/** A task the rule made from a source with this description, left empty as the bug left them. */
async function emptyCopyOf(title: string, sourceDescription: string) {
  const source = await world.specTask(title, sourceDescription);
  return { source, created: await leftEmpty(await world.deliverAndRunRule(source)) };
}

/** The rule-created task without the description and image files the fixed rule gave it. */
async function leftEmpty(created: CrossBoardTask): Promise<CrossBoardTask> {
  await world.db.update(tasks).set({ description: null }).where(eq(tasks.id, created.id));
  await world.db.delete(attachments).where(eq(attachments.taskId, created.id));
  return created;
}

async function writeDescription(task: CrossBoardTask, description: string) {
  const res = await world.call('admin', 'PATCH', `/tasks/${task.number}`, { description });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function descriptionOf(task: CrossBoardTask): Promise<string | null> {
  const [row] = await world.db.select().from(tasks).where(eq(tasks.id, task.id));
  return row!.description;
}

async function eventsOf(task: CrossBoardTask) {
  return world.db
    .select()
    .from(events)
    .where(eq(events.entityId, task.id))
    .orderBy(asc(events.seq));
}

test('the dry run lists the task numbers to fill and changes nothing', async () => {
  const { created } = await emptyCopyOf('Especificar operação', '<p>O que fazer.</p>');
  const eventsBefore = await eventsOf(created);

  const report = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: false });

  expect(report).toEqual({ found: [created.number], filled: [], skipped: [] });
  expect(await descriptionOf(created)).toBeNull();
  expect(await eventsOf(created)).toEqual(eventsBefore);
});

test('applying fills the description from the source, as the system, in the task’s Registro', async () => {
  const { created } = await emptyCopyOf('Especificar operação', '<p>O que fazer.</p>');

  const report = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });

  expect(report).toEqual({ found: [created.number], filled: [created.number], skipped: [] });
  expect(await descriptionOf(created)).toBe('<p>O que fazer.</p>');
  const log = await world.call('developer', 'GET', `/tasks/${created.number}/log`);
  const update = log.body.items.find((entry: { type: string }) => entry.type === 'task.updated');
  expect(update).toMatchObject({
    data: { before: { description: null }, after: { description: '<p>O que fazer.</p>' } },
  });
  const [written] = await world.db
    .select()
    .from(events)
    .where(and(eq(events.entityId, created.id), eq(events.type, 'task.updated')));
  expect(written).toMatchObject({ actorType: 'system' });
});

test('the source’s inline images become the task’s own files, readable on its board', async () => {
  const source = await world.specTask('Com imagem');
  const image = await world.uploadImage(source.number, 'bytes da imagem');
  await writeDescription(source, descriptionWithImage(image.id));
  const created = await leftEmpty(await world.deliverAndRunRule(source));

  await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });

  const files = await world.db.select().from(attachments).where(eq(attachments.taskId, created.id));
  expect(files).toHaveLength(1);
  expect(await descriptionOf(created)).toContain(`data-attachment-id="${files[0]!.id}"`);
  const download = await world.call('developer', 'GET', `/attachments/${files[0]!.id}/download`);
  expect(download.status).toBe(200);
  expect(download.raw.toString()).toBe('bytes da imagem');
});

test('a description someone wrote since, or wrote and erased, is never touched', async () => {
  const written = await emptyCopyOf('Escrita depois', '<p>Fonte.</p>');
  await writeDescription(written.created, '<p>Escrito pelo time.</p>');
  const erased = await emptyCopyOf('Apagada depois', '<p>Fonte.</p>');
  await writeDescription(erased.created, '<p>Rascunho.</p>');
  await writeDescription(erased.created, '');

  const report = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });

  expect(report.found).toEqual([]);
  expect(await descriptionOf(written.created)).toBe('<p>Escrito pelo time.</p>');
  expect(await descriptionOf(erased.created)).toBeNull();
});

test('only tasks a rule made on or after the day given, from a source with a description', async () => {
  const sourceEmpty = await world.specTask('Fonte vazia');
  await world.deliverAndRunRule(sourceEmpty);
  // "Criar a partir desta" brings the description into the form; an empty one there was a choice.
  const source = await world.specTask('Fonte', '<p>Fonte.</p>');
  const byHand = await world.call('specWriter', 'POST', '/tasks', {
    boardId: world.specBoardId,
    projectId: world.projectId,
    title: 'Feita a partir',
    createdFromNumber: source.number,
  });
  expect(byHand.status).toBe(201);
  await emptyCopyOf('Feita pela regra', '<p>Fonte.</p>');

  const tomorrow = new Date(world.t.clock.now().getTime() + 86_400_000);
  const later = await fillRuleCreatedDescriptions(world.db, companyId, {
    since: tomorrow,
    apply: false,
  });
  const all = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: false });

  expect(later.found).toEqual([]);
  expect(all.found).toHaveLength(1);
});

test('a task whose description is open in someone’s editor is skipped, to try again later', async () => {
  const { created } = await emptyCopyOf('Em edição', '<p>Fonte.</p>');
  const lease = await world.call('developer', 'POST', `/tasks/${created.number}/description-edit`, {
    leaseId: randomUUID(),
  });
  expect(lease.status).toBe(200);

  const report = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });

  expect(report).toEqual({
    found: [created.number],
    filled: [],
    skipped: [{ number: created.number, reason: 'being_edited' }],
  });
  expect(await descriptionOf(created)).toBeNull();
});

test('running it again changes nothing', async () => {
  const { created } = await emptyCopyOf('Uma vez', '<p>Fonte.</p>');
  await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });
  const eventsAfterFirst = await eventsOf(created);

  const again = await fillRuleCreatedDescriptions(world.db, companyId, { since, apply: true });

  expect(again).toEqual({ found: [], filled: [], skipped: [] });
  expect(await eventsOf(created)).toEqual(eventsAfterFirst);
});
