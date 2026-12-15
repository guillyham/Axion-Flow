// Regression: the Runrun.it import brings in whatever people typed there, and its HTML decodes
// entities like `&#1;` into raw control characters. Everything it keeps must be cleaned the same
// way as text typed here (@rr/shared text.ts): composed (NFC), no control characters, no
// zero-width characters at the ends, emoji and accents kept, and cut by characters, never
// through an emoji.
import { clients, externalRefs, taskComments, tasks, type Db } from '@rr/db';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { and, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { seedCompany } from '../test/helpers.js';
import { importCommentsCommand } from './comments.js';
import { fakeSource, fixture } from './fake-runrunit.js';
import { importerActor } from './imported-rows.js';
import { importFromRunrunit } from './runrunit-import.js';
import { importFilesIn } from './test-import-files.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
  } = await seedCompany(db));
});

afterEach(async () => {
  await drop();
});

const decomposed = 'Geração'.normalize('NFD');

async function ourId(entityType: string, externalId: string | number): Promise<string> {
  const [ref] = await db
    .select({ internalId: externalRefs.internalId })
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.companyId, companyId),
        eq(externalRefs.entityType, entityType),
        eq(externalRefs.externalId, String(externalId)),
      ),
    );
  return ref!.internalId;
}

async function runImport(only: string[], options: Parameters<typeof fakeSource>[1] = {}) {
  const { source, progress } = await fakeSource(await tempDirForThisTest('runrunit'), options);
  return importFromRunrunit({
    db,
    source,
    progress,
    companyId,
    only,
    log: () => {},
    files: importFilesIn(await tempDirForThisTest('files')),
  });
}

test('names, titles and descriptions from Runrun.it are cleaned like typed text', async () => {
  const nastyClients = fixture<{ id: number; name: string }[]>('clients').map((client, index) =>
    index === 0 ? { ...client, name: `\uFEFF${decomposed}\u0000 Fiscal 🧾\u200B ` } : client,
  );
  const longTitle = `${'🧾'.repeat(499)}👍🏽`;
  const nastyTasks = fixture<{ id: number; title: string }[]>('tasks').map((task) => {
    if (task.id === 64068) return { ...task, title: ` ${decomposed}\r\nde NF-e\u0007 ` };
    if (task.id === 63950) return { ...task, title: longTitle };
    return task;
  });

  await runImport(['users', 'clients', 'boards', 'tasks', 'task-details'], {
    lists: { clients: nastyClients, tasks: nastyTasks },
    descriptions: { 64068: { id: 64068, description: `<p>${decomposed} &#1;ok 👍🏽</p>` } },
  });

  const [client] = await db
    .select({ name: clients.name })
    .from(clients)
    .where(eq(clients.id, await ourId('client', nastyClients[0]!.id)));
  expect(client!.name).toBe('Geração Fiscal 🧾');

  const [renamed] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, await ourId('task', 64068)));
  expect(renamed!.title).toBe('Geração de NF-e');
  expect(renamed!.description).toBe('<p>Geração ok 👍🏽</p>');

  const [cut] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, await ourId('task', 63950)));
  // 500 characters as PostgreSQL counts them: the skin-tone modifier is the 501st and is cut off.
  expect(cut!.title).toBe(`${'🧾'.repeat(499)}👍`);
});

test('a comment from Runrun.it keeps its lines and loses decoded control characters', async () => {
  await runImport(['users', 'boards', 'tasks']);

  await executeCommand(
    db,
    { actor: importerActor(companyId), now: new Date() },
    importCommentsCommand,
    {
      taskId: 64068,
      records: [
        {
          id: 1,
          user_id: 'bruno-lima',
          text: `<p>${decomposed} &#1;ok</p><p>👋🏽 segunda linha</p>`,
          created_at: '2026-11-27T18:30:00-03:00',
        },
      ],
    },
  );

  const [comment] = await db
    .select({ body: taskComments.body })
    .from(taskComments)
    .where(eq(taskComments.id, await ourId('comment', 1)));
  expect(comment!.body).toBe('Geração ok\n👋🏽 segunda linha');
});
