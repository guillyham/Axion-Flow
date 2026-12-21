// Regression (owner, 2026-12-21): "Criar a partir desta" on a task with a tag showed the tag with
// no × to take it off. Each tag chip of the new-task form now has the task screen's ×.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/new-task-clone-tag-remove/${name}.png`, import.meta.url));

test('a tag that came from the copied task can be taken off with its ×', async ({ page }) => {
  await logIn(page, seed.userA);
  const tagName = `Etiqueta copiada ${Date.now()}`;
  const tag = await postJson<{ id: string }>(page, '/api/v1/tags', { name: tagName });
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Tarefa com etiqueta e2e',
  });
  const saved = await page.request.put(`/api/v1/tasks/${task.number}/tags`, {
    data: { tagIds: [tag.id] },
  });
  expect(saved.ok()).toBe(true);

  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: `Ações da tarefa ${task.number}` }).click();
  await page.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
  const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${task.number}` });
  const chip = form.locator('.new-task-chip--tag').filter({ hasText: tagName });
  await expect(chip).toBeVisible();
  await page.screenshot({ path: screenshot('with-tag') });

  await form.getByRole('button', { name: `Remover a etiqueta ${tagName}` }).click();

  await expect(chip).toHaveCount(0);
});
