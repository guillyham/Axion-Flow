// Tags in the task summary: + opens a search box over the company's
// tags (accents and capitals ignored); ticking one puts it on the task and ticking it again takes
// it off; a name no tag has shows a NOVO row that creates the tag and puts it on the task; Cancelar
// closes. Anyone who may edit the task gets the NOVO row there; creating tags anywhere else (the
// Configurações list) still needs "Tags" in Cadastros (`lists.tags`), and the server refuses others.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

type TaskTags = { tags: { id: string; name: string }[] };
type Tag = { id: string; name: string; color: string | null; isArchived: boolean };

async function createTask(page: Page, title: string): Promise<number> {
  return (
    await postJson<{ number: number }>(page, '/api/v1/tasks', { boardId: seed.boardId, title })
  ).number;
}

async function tagNamesOn(page: Page, number: number): Promise<string[]> {
  const task = await getJson<TaskTags>(page, `/api/v1/tasks/${number}`);
  return task.tags.map((tag) => tag.name).sort();
}

/** The task in its tab, with the tag picker open; the search box has the focus. */
async function openTagPicker(page: Page, number: number) {
  await page.goto(`/tasks/${number}`);
  const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
  await summary.getByRole('button', { name: 'Adicionar tag' }).click();
  const picker = page.getByRole('dialog', { name: 'Tags' });
  const search = picker.getByRole('combobox', { name: 'Buscar tag' });
  await expect(search).toBeFocused();
  return { summary, picker, search, list: picker.getByRole('listbox', { name: 'Tags' }) };
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/tags', { name: 'Prioridade máxima', color: '#7C3AED' });
  const archived = await postJson<Tag>(page, '/api/v1/tags', { name: 'Arquivada antiga' });
  await page.request.patch(`/api/v1/tags/${archived.id}`, { data: { isArchived: true } });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  await page.close();
});

test('the search finds an existing tag; a tick puts it on the task and another takes it off', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Tag existente');
  const { summary, picker, search, list } = await openTagPicker(page, number);

  // Accents and capitals do not matter; archived tags are not offered.
  await search.fill('PRIORIDADE MAXIMA');
  await expect(list.getByRole('option')).toHaveText(['Prioridade máxima']);
  await search.fill('arquivada');
  await expect(list.getByRole('option', { name: 'Arquivada antiga' })).toHaveCount(0);
  await search.fill('prioridade');
  await page.keyboard.press('Enter');

  const chips = summary.getByRole('list', { name: 'Tags da tarefa' });
  await expect(chips.getByRole('listitem')).toHaveText(['Prioridade máxima']);
  await expect.poll(() => tagNamesOn(page, number)).toEqual(['Prioridade máxima']);
  await expect(list.getByRole('option', { name: 'Prioridade máxima' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await list.getByRole('option', { name: 'Prioridade máxima' }).click();
  await expect(chips).toHaveCount(0);
  await expect.poll(() => tagNamesOn(page, number)).toEqual([]);

  await picker.getByRole('button', { name: 'Cancelar' }).click();
  await expect(picker).toHaveCount(0);
  await expect(summary.getByRole('button', { name: 'Adicionar tag' })).toBeFocused();
});

test('a name no tag has shows NOVO, which creates the tag and puts it on the task', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Tag nova');
  const { summary, search, list } = await openTagPicker(page, number);

  await search.fill('Homologação cliente');
  const novo = list.getByRole('option', { name: 'Criar a tag Homologação cliente' });
  await expect(novo).toBeVisible();
  await expect(novo).toContainText('NOVO');
  // An exact name, whatever its accents and capitals, is the existing tag: no NOVO.
  await search.fill('prioridade MÁXIMA');
  await expect(list.getByRole('option', { name: /^Criar a tag/ })).toHaveCount(0);

  await search.fill('Homologação cliente');
  await novo.click();
  await expect(
    summary.getByRole('list', { name: 'Tags da tarefa' }).getByRole('listitem'),
  ).toHaveText(['Homologação cliente']);
  await expect.poll(() => tagNamesOn(page, number)).toEqual(['Homologação cliente']);
  const { items } = await getJson<{ items: Tag[] }>(page, '/api/v1/tags');
  const created = items.find((tag) => tag.name === 'Homologação cliente');
  expect(created).toMatchObject({ color: null, isArchived: false });

  // Created once: now it is an existing tag, ticked.
  await search.fill('homologacao cliente');
  await expect(list.getByRole('option')).toHaveText(['Homologação cliente']);
  await expect(list.getByRole('option')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Tags' })).toHaveCount(0);
});

test('a member without the Tags permission creates a tag through a task they edit, not in Configurações', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  const number = await createTask(page, 'Tag sem permissão');
  const { summary, search, list } = await openTagPicker(page, number);

  // Editing the task is enough to create a tag from it (the task's own route checks that).
  await search.fill('Criada pela tarefa');
  await list.getByRole('option', { name: 'Criar a tag Criada pela tarefa' }).click();
  await expect(
    summary.getByRole('list', { name: 'Tags da tarefa' }).getByRole('listitem'),
  ).toHaveText(['Criada pela tarefa']);
  await expect.poll(() => tagNamesOn(page, number)).toEqual(['Criada pela tarefa']);

  // Tag management in Configurações still needs the permission: the server refuses it.
  const refused = await page.request.post('/api/v1/tags', { data: { name: 'Pela API' } });
  expect(refused.status()).toBe(403);
  await context.close();
});
