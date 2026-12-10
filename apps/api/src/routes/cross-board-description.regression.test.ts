// Bug 2026-12-10 (owner report from production): a task that a board rule "Criar em outro quadro"
// created on another board came out with an empty description. The rule copied the source's title
// but never its description, since the rule was added (project_rr e2c84f3b, 2026-12-03). The
// created task now carries the source's description, and its inline images become the new task's
// own files, so people who see only the target board can read them.
import { attachments, tasks } from '@rr/db';
import { eq } from 'drizzle-orm';
import {
  createCrossBoardWorld,
  descriptionWithImage,
  type CrossBoardWorld,
} from '../test/cross-board-fixtures.js';

let world: CrossBoardWorld;
beforeAll(async () => {
  world = await createCrossBoardWorld();
});
afterAll(async () => world?.close());

test('the task a board rule creates on another board carries the source task’s description', async () => {
  const source = await world.specTask(
    '[ESPECIFICAR] Implementar tipo de operação',
    '<p>Regras do tipo de operação.</p>',
  );

  const created = await world.deliverAndRunRule(source);

  const read = await world.call('developer', 'GET', `/tasks/${created.number}`);
  expect(read.status).toBe(200);
  expect(read.body.description).toBe('<p>Regras do tipo de operação.</p>');
});

test('its inline images become the new task’s own files, readable on the target board alone', async () => {
  const source = await world.specTask('Com imagem');
  const image = await world.uploadImage(source.number, 'bytes da imagem');
  const description = descriptionWithImage(image.id);
  const edited = await world.call('specWriter', 'PATCH', `/tasks/${source.number}`, {
    description,
  });
  expect(edited.status).toBe(200);

  const created = await world.deliverAndRunRule(source);

  const files = await world.db.select().from(attachments).where(eq(attachments.taskId, created.id));
  expect(files).toHaveLength(1);
  const copy = files[0]!;
  expect(copy.id).not.toBe(image.id);
  const [saved] = await world.db.select().from(tasks).where(eq(tasks.id, created.id));
  expect(saved!.description).toContain(`data-attachment-id="${copy.id}"`);
  expect(saved!.description).toContain('Ver o print acima.');
  // The developer sees Sprint 161 only: the copy is theirs to open, the source's file is not.
  const download = await world.call('developer', 'GET', `/attachments/${copy.id}/download`);
  expect(download.status).toBe(200);
  expect(download.raw.toString()).toBe('bytes da imagem');
  expect((await world.call('developer', 'GET', `/attachments/${image.id}/download`)).status).toBe(
    404,
  );
});

test('a source without a description makes a task without one', async () => {
  const source = await world.specTask('Sem descrição');

  const created = await world.deliverAndRunRule(source);

  const [saved] = await world.db.select().from(tasks).where(eq(tasks.id, created.id));
  expect(saved!.description).toBeNull();
});

test('an image whose file was deleted from the source does not stop the rule', async () => {
  const source = await world.specTask('Imagem apagada');
  const image = await world.uploadImage(source.number, 'bytes');
  await world.call('specWriter', 'PATCH', `/tasks/${source.number}`, {
    description: descriptionWithImage(image.id),
  });
  expect((await world.call('specWriter', 'DELETE', `/attachments/${image.id}`)).status).toBe(204);

  const created = await world.deliverAndRunRule(source);

  const [saved] = await world.db.select().from(tasks).where(eq(tasks.id, created.id));
  expect(saved!.description).toContain('Ver o print acima.');
});
