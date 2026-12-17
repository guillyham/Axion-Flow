// One search narrows the whole board, including unloaded tasks and collapsed done columns.
import { expect, test } from '@playwright/test';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

test('one board search finds tasks across stages and beyond the loaded page', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Busca unificada' });
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  for (let index = 0; index < 31; index++) {
    await postTask(page, { boardId: board.id, title: `Outra tarefa ${index}` });
  }
  for (const [title, stageId] of [
    ['Unificada backlog', undefined],
    ['Unificada trabalhando', working.id],
    ['Unificada entregue', done.id],
  ] as const) {
    const task = await postTask<{ number: number }>(page, {
      boardId: board.id,
      title,
    });
    if (stageId) await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId });
  }
  await page.goto(`/boards/${board.id}`);
  const filters = page.getByRole('complementary', { name: 'Filtros', exact: true });
  const search = filters.getByRole('searchbox', { name: 'Buscar na board', exact: true });
  await expect(filters.getByRole('searchbox')).toHaveCount(2); // Find a field + search the board.
  await expect(page.getByRole('article', { name: /Unificada backlog/ })).toHaveCount(0);
  await search.fill('Unificada');
  await expect(page.getByRole('article', { name: /Unificada backlog/ })).toBeVisible();
  await expect(page.getByRole('article', { name: /Unificada trabalhando/ })).toBeVisible();
  await expect(page.getByRole('article', { name: /Outra tarefa/ })).toHaveCount(0);
  const delivered = page.getByRole('button', {
    name: 'Entregue, 1 tarefa, coluna recolhida: abrir',
  });
  await delivered.click();
  await expect(page.getByRole('article', { name: /Unificada entregue/ })).toBeVisible();
  await expect(filters.locator('.filters__count')).toHaveText('1 ativo');
  await filters.getByRole('button', { name: 'Recolher filtros' }).click();
  await page.getByRole('button', { name: /^Expandir filtros/ }).click();
  await expect(search).toHaveValue('Unificada');
  await filters.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('article', { name: /Outra tarefa/ })).toHaveCount(30);
});

// Owner, 2026-12-16: a word that is only in the description or a comment was not found.
test('the searches of the board and of Eu look in the description and the comments', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Busca conteúdo' });
  const { id: anaId } = await getJson<{ id: string }>(page, '/api/v1/auth/me');
  const create = (title: string, more: object) =>
    postTask<{ number: number }>(page, { boardId: board.id, title, ...more });
  await create('Autenticar parceiro', {
    description: '<p>Enviar o <strong>clientidzeta</strong> no cabeçalho</p>',
    assigneeIds: [anaId],
  });
  const commented = await create('Somente no comentário', { assigneeIds: [anaId] });
  await postJson(page, `/api/v1/tasks/${commented.number}/comments`, {
    body: '<p>Falta o clientidzeta</p>',
  });
  // Somebody else's task, created here for nobody: it is on the board and not in Eu.
  await create('De outra pessoa', { description: '<p>clientidzeta</p>' });
  await create('Sem a palavra', { assigneeIds: [anaId] });
  // The worker reads what was written a moment later.
  await expect
    .poll(async () => {
      const path = `/api/v1/tasks?boardId=${board.id}&search=clientidzeta`;
      return (await getJson<{ items: unknown[] }>(page, path)).items.length;
    })
    .toBe(3);

  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole('article', { name: /Sem a palavra/ })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Buscar na board', exact: true }).fill('clientidzeta');
  await expect(page.getByRole('article', { name: /Sem a palavra/ })).toHaveCount(0);
  for (const title of [/Autenticar parceiro/, /Somente no comentário/, /De outra pessoa/])
    await expect(page.getByRole('article', { name: title })).toBeVisible();

  await page.goto('/eu');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill('clientidzeta');
  const forMe = page.getByRole('list', { name: 'Tarefas para mim' });
  await expect(forMe.getByText('Autenticar parceiro')).toBeVisible();
  await expect(forMe.getByText('Somente no comentário')).toBeVisible();
  await expect(forMe.getByText('De outra pessoa')).toHaveCount(0);
});
