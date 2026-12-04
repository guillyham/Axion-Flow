// Regression: task tabs are saved with a debounce (preferences.ts), so a reload in the first
// 800 ms after opening a task lost its tab. The pending save is now sent when the page goes away.
import { expect, test } from '@playwright/test';
import type { E2eSeed } from './support/api-server.js';
import { findInColumn } from './support/board.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;

test('a task tab opened right before a reload is still there after it', async ({ browser }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(seed.userB.username);
  await page.getByLabel('Senha', { exact: true }).fill(seed.userB.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();

  const title = 'Aberta antes de recarregar';
  const created = await page.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title },
  });
  expect(created.ok()).toBe(true);
  const { number } = (await created.json()) as { number: number };
  const cleared = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: [] },
  });
  expect(cleared.ok()).toBe(true);

  await page.goto(`/boards/${seed.boardId}`);
  await findInColumn(page, 'Backlog', number);
  await page.getByRole('main').getByRole('link', { name: title }).click();
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  const tab = strip.getByRole('link', { name: new RegExp(`^#${number} `) });
  await expect(tab).toBeVisible();

  // Back on the board (a task URL would open its own tab again), then reload at once, well
  // inside the save delay.
  await strip.getByRole('link', { name: seed.boardName }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await page.reload();

  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await expect(tab).toBeVisible();

  // The other specs expect this seed user to start without task tabs.
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  await context.close();
});
