// Regression (owner, 2026-12-21): scrolling a task, going to another tab and coming back showed
// the task at the top again. Its tab now keeps how far it was scrolled.
import { expect, test } from '@playwright/test';
import { logIn, postTask, seed } from './support/session.js';

const LONG_DESCRIPTION = Array.from(
  { length: 80 },
  (_, index) => `<p>Linha ${index + 1} da descrição longa</p>`,
).join('');

test('a task scrolled, left for another tab and shown again is still scrolled', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const long = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Rolagem que volta e2e',
    description: LONG_DESCRIPTION,
  });
  const other = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Outra aba e2e',
  });
  // Both open as tabs, and only these, so both show on the strip.
  const tabs = await page.request.patch('/api/v1/me/preferences', {
    data: { taskTabs: [other.number, long.number] },
  });
  expect(tabs.ok()).toBe(true);
  await page.goto(`/tasks/${long.number}`);
  const panel = page.locator('.task-parts__panel');
  await expect(panel).toContainText('Linha 80');
  await panel.evaluate((element) => element.scrollTo({ top: 900 }));
  await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBe(900);

  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await strip.getByRole('link', { name: new RegExp(`^#${other.number} `) }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${other.number}$`));
  await strip.getByRole('link', { name: new RegExp(`^#${long.number} `) }).click();

  await expect(page).toHaveURL(new RegExp(`/tasks/${long.number}$`));
  await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBe(900);
});
