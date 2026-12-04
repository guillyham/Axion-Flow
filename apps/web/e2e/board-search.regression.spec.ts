// One search narrows the whole board, including unloaded tasks and collapsed done columns.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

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
    await postJson(page, '/api/v1/tasks', { boardId: board.id, title: `Outra tarefa ${index}` });
  }
  for (const [title, stageId] of [
    ['Unificada backlog', undefined],
    ['Unificada trabalhando', working.id],
    ['Unificada entregue', done.id],
  ] as const) {
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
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
