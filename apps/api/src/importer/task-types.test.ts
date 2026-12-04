import { readFileSync } from 'node:fs';
import { events, externalRefs, taskTypes, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { and, eq } from 'drizzle-orm';
import { seedCompany } from '../test/helpers.js';
import { createRunrunitClient } from './runrunit-client.js';
import { importTaskTypes, type RunrunitTaskType } from './task-types.js';

// Synthetic GET /task_types contract examples: 65 generic types, with no company catalogue.
const savedTaskTypes: RunrunitTaskType[] = JSON.parse(
  readFileSync(new URL('./fixtures/task_types.json', import.meta.url), 'utf8'),
);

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

/** A Runrun.it client whose fetch answers GET /task_types with `types`, counting requests. */
function clientServing(types: unknown) {
  const urls: string[] = [];
  const client = createRunrunitClient({
    appKey: 'test-app-key',
    userToken: 'test-user-token',
    sleep: async () => {},
    fetch: async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify(types), { status: 200 });
    },
  });
  return { client, urls };
}

async function runImport(types: unknown, now = new Date()) {
  const { client } = clientServing(types);
  return importTaskTypes({ db, client, companyId, now });
}

function byName(rows: (typeof taskTypes.$inferSelect)[], name: string) {
  const row = rows.find((type) => type.name === name);
  if (!row) throw new Error(`No task type named ${name}`);
  return row;
}

const companyTypes = () => db.select().from(taskTypes).where(eq(taskTypes.companyId, companyId));

const importEvents = () =>
  db
    .select()
    .from(events)
    .where(and(eq(events.companyId, companyId), eq(events.type, 'task_type.imported')))
    .orderBy(events.seq);

test('importing the saved answer creates all 65 types with their colour, effort and visibility', async () => {
  const summary = await runImport(savedTaskTypes);

  expect(summary).toEqual({ requests: 1, created: 65, updated: 0, unchanged: 0 });
  const rows = await companyTypes();
  expect(rows).toHaveLength(65);

  const web = byName(rows, 'Tipo de exemplo 31');
  expect(web).toMatchObject({
    color: '#11d4c4',
    isHidden: false,
    standardEffortMinutes: 240,
    isDefault: false,
    shortName: null,
    isChainable: false,
  });
  expect(byName(rows, 'Tipo de exemplo 43').standardEffortMinutes).toBe(510);
  expect(byName(rows, 'Tipo de exemplo 55').isDefault).toBe(true);
  // Hidden in Runrun.it: kept, but marked hidden.
  expect(byName(rows, 'Tipo de exemplo 19').isHidden).toBe(true);
  // Runrun.it sends no colour for this one.
  expect(byName(rows, 'Tipo de exemplo 46').color).toBeNull();

  const refs = await db.select().from(externalRefs).where(eq(externalRefs.companyId, companyId));
  expect(refs).toHaveLength(65);
  expect(refs.find((ref) => ref.externalId === '100031')).toMatchObject({
    source: 'runrunit',
    entityType: 'task_type',
    internalId: web.id,
  });
});

test('each created type has a task_type.imported event written by the importer', async () => {
  await runImport(savedTaskTypes);

  const written = await importEvents();
  expect(written).toHaveLength(65);
  const web = byName(await companyTypes(), 'Tipo de exemplo 31');
  const event = written.find((row) => row.entityId === web.id);
  expect(event).toMatchObject({ entityType: 'task_type', actorType: 'importer' });
  expect(event!.payload).toEqual({
    source: 'runrunit',
    externalId: '100031',
    before: null,
    after: {
      name: 'Tipo de exemplo 31',
      shortName: null,
      color: '#11d4c4',
      isChainable: false,
      isHidden: false,
      standardEffortMinutes: 240,
      isDefault: false,
    },
  });
});

test('importing the same answer again changes nothing and writes no event', async () => {
  await runImport(savedTaskTypes);
  const before = await companyTypes();

  const summary = await runImport(savedTaskTypes, new Date(Date.now() + 60_000));

  expect(summary).toEqual({ requests: 1, created: 0, updated: 0, unchanged: 65 });
  expect(await companyTypes()).toEqual(before);
  expect(await importEvents()).toHaveLength(65);
});

test('a type renamed in Runrun.it is renamed here, keeping its id', async () => {
  await runImport(savedTaskTypes);
  const original = byName(await companyTypes(), 'Tipo de exemplo 53');
  const renamed = savedTaskTypes.map((type) =>
    type.id === 100053 ? { ...type, name: 'Revisão de código' } : type,
  );

  const summary = await runImport(renamed);

  expect(summary).toEqual({ requests: 1, created: 0, updated: 1, unchanged: 64 });
  const rows = await companyTypes();
  expect(rows).toHaveLength(65);
  expect(byName(rows, 'Revisão de código').id).toBe(original.id);
  const last = (await importEvents()).at(-1)!;
  expect(last.entityId).toBe(original.id);
  expect(last.payload).toEqual({
    source: 'runrunit',
    externalId: '100053',
    before: { name: 'Tipo de exemplo 53' },
    after: { name: 'Revisão de código' },
  });
});

test('a type hidden later in Runrun.it stays here, marked hidden', async () => {
  await runImport(savedTaskTypes);
  const hidden = savedTaskTypes.map((type) =>
    type.id === 100031 ? { ...type, is_visible: false } : type,
  );

  await runImport(hidden);

  const web = byName(await companyTypes(), 'Tipo de exemplo 31');
  expect(web.isHidden).toBe(true);
  expect((await importEvents()).at(-1)!.payload).toMatchObject({
    before: { isHidden: false },
    after: { isHidden: true },
  });
});

test('the short name set here survives a re-import', async () => {
  await runImport(savedTaskTypes);
  const review = byName(await companyTypes(), 'Tipo de exemplo 53');
  await db.update(taskTypes).set({ shortName: 'REVISÃO' }).where(eq(taskTypes.id, review.id));

  const summary = await runImport(savedTaskTypes);

  expect(summary.unchanged).toBe(65);
  expect(byName(await companyTypes(), 'Tipo de exemplo 53').shortName).toBe('REVISÃO');
});

test('the import reads Runrun.it with a single GET /task_types', async () => {
  const { client, urls } = clientServing(savedTaskTypes);

  await importTaskTypes({ db, client, companyId, now: new Date() });

  expect(urls).toEqual(['https://runrun.it/api/v1.0/task_types']);
});

test('an answer that is not a list of task types is refused before anything is written', async () => {
  await expect(runImport({ error: 'not a list' })).rejects.toThrow(/task_types/);
  expect(await companyTypes()).toHaveLength(0);
});
