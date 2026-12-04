// The task screen says which board the task is on, and the board's name opens it. A task opened
// from Buscar em tudo can live on any board, so without this a task from Sprint 161 next to the
// Sprint 150 tab looked like a Sprint 150 task (reported with #64124).
import { expect, test } from '@playwright/test';
import type { E2eSeed } from './support/api-server.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;

test.afterEach(async ({ page }) => {
  // Leave the shared seed user without task tabs, as the other specs expect.
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
});

test('the task summary names the task’s board, and the name opens that board', async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(seed.userA.username);
  await page.getByLabel('Senha', { exact: true }).fill(seed.userA.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();

  const title = 'Em qual quadro estou';
  const created = await page.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title },
  });
  expect(created.ok()).toBe(true);
  const { number } = (await created.json()) as { number: number };

  await page.goto(`/tasks/${number}`);
  const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
  const boardLink = summary.getByRole('link', { name: `Quadro: ${seed.boardName}` });
  await expect(boardLink).toBeVisible();

  await boardLink.click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
});
