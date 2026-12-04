// Regression: the first save of an imported task's description wrote the whole description as one
// huge "mudou a descrição" entry. Runrun.it's HTML is stored as imported (`<li>login</li>`), while
// the editor writes the same content its own way (`<li><p>login</p></li>`, attributes reordered,
// a checklist item's box markup, `<pre><code>`), so every line looked changed. A save whose only
// difference is how the editor writes the same content is not a change: nothing is written and
// nothing reaches Registro.
import { descriptionOf } from '../importer/task-details.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let cookie: string;
let boardId: string;
let projectId: string;
const leaseId = '33333333-3333-4333-8333-333333333333';

/** A Runrun.it (Quill) description, as GET /tasks/:id/description answers it. */
const RUNRUNIT_HTML =
  '<p>Listar as mudanças da <b>build 2</b>:</p><ul><li>login</li><li>relatórios &amp; gráficos</li></ul>' +
  '<p>Ver <a href="https://example.com/x?a=1" target="_blank" rel="noopener">link</a></p><p><br></p>' +
  '<ol><li>um</li><li class="ql-indent-1">dois</li></ol><ul data-checked="false"><li>tarefa</li></ul>' +
  '<p><u>sub</u> <s>riscado</s></p><pre class="ql-syntax">code\nline</pre><blockquote>cit</blockquote><h2>Título</h2>';

/**
 * What the web editor (Tiptap, `editorHtml`) writes after opening the imported description above
 * and changing nothing: taken from the real editor in apps/web.
 */
const EDITOR_HTML =
  '<p>Listar as mudanças da <strong>build 2</strong>:</p><ul><li><p>login</p></li><li><p>relatórios &amp; gráficos</p></li></ul>' +
  '<p>Ver <a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com/x?a=1">link</a></p>' +
  '<ol><li><p>um</p></li><li><p>dois</p></li></ol>' +
  '<ul data-type="taskList"><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>tarefa</p></div></li></ul>' +
  '<p><u>sub</u> <s>riscado</s></p><pre><code>code\nline</code></pre><blockquote><p>cit</p></blockquote><h2>Título</h2><p></p>';

async function newImportedTask(): Promise<number> {
  const task = await t.app.inject({
    method: 'POST',
    url: '/api/v1/tasks',
    headers: { cookie },
    payload: { boardId, projectId, title: 'Imported from Runrun.it' },
  });
  const number: number = task.json().number;
  // Stored exactly as the importer stores it (descriptionOf keeps Quill's structure).
  await saveDescription(number, descriptionOf(RUNRUNIT_HTML));
  return number;
}

async function saveDescription(number: number, description: string | null) {
  await t.app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/description-edit`,
    headers: { cookie },
    payload: { leaseId },
  });
  const saved = await t.app.inject({
    method: 'PATCH',
    url: `/api/v1/tasks/${number}`,
    headers: { cookie },
    payload: { description, editLeaseId: leaseId },
  });
  await t.app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/description-edit/release`,
    headers: { cookie },
    payload: { leaseId },
  });
  return saved;
}

async function descriptionChanges(number: number) {
  const log = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/${number}/log?limit=100`,
    headers: { cookie },
  });
  return log
    .json()
    .items.filter(
      (entry: { type: string; data: { after?: object } }) =>
        entry.type === 'task.updated' && entry.data.after && 'description' in entry.data.after,
    );
}

beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  const board = await t.app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie },
    payload: { name: 'Imported descriptions' },
  });
  boardId = board.json().id;
  projectId = await createTestProject(t.db, admin);
});
afterAll(async () => {
  await t?.close();
});

test('saving an imported description unchanged from the editor records no description change', async () => {
  const number = await newImportedTask();
  const before = await descriptionChanges(number);

  const saved = await saveDescription(number, EDITOR_HTML);

  expect(saved.statusCode).toBe(200);
  expect(saved.json().description).toBe(descriptionOf(RUNRUNIT_HTML));
  expect(await descriptionChanges(number)).toHaveLength(before.length);
});

test('a real change to an imported description is still recorded', async () => {
  const number = await newImportedTask();
  const before = await descriptionChanges(number);

  const saved = await saveDescription(number, EDITOR_HTML.replace('login', 'login e senha'));

  expect(saved.statusCode).toBe(200);
  expect(saved.json().description).toContain('login e senha');
  expect(await descriptionChanges(number)).toHaveLength(before.length + 1);
});

test('a change only inside a code block keeps its spaces and is recorded', async () => {
  const number = await newImportedTask();
  const before = await descriptionChanges(number);

  await saveDescription(number, EDITOR_HTML.replace('code\nline', 'code\n  line'));

  expect(await descriptionChanges(number)).toHaveLength(before.length + 1);
});
