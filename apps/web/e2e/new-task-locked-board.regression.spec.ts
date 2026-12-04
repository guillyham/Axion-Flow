// Regression: the new-task form's Quadro listed a locked board, and Salvar then failed with the
// server's English "This board is locked". A locked board (or one of a locked team) is not
// offered.
import { expect, test } from '@playwright/test';
import { optionNamed, pickerField } from './support/pickers.js';
import { logIn, postJson, seed } from './support/session.js';

test('a locked board is not offered in Quadro', async ({ page }) => {
  await logIn(page, seed.userA);
  const run = Date.now().toString(36);
  const open = await postJson<{ id: string }>(page, '/api/v1/boards', { name: `Aberto ${run}` });
  const locked = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Bloqueado ${run}`,
  });
  const lockedNow = await page.request.patch(`/api/v1/boards/${locked.id}`, {
    data: { isLocked: true },
  });
  expect(lockedNow.ok()).toBe(true);

  // From the seed board, not the locked one: visiting a board makes it the shared seed user's
  // current board, which other specs running at the same time open their forms on. A locked
  // starting board being dropped is covered by isClosedBoard's unit test.
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();

  await pickerField(form, 'Quadro').click();
  await form.getByRole('combobox', { name: /^Digite para procurar/ }).fill(run);
  const list = form.getByRole('listbox', { name: 'Quadro' });
  await expect(optionNamed(list, `Aberto ${run}`)).toBeVisible();
  await expect(optionNamed(list, `Bloqueado ${run}`)).toHaveCount(0);
  expect(open.id).toBeTruthy();
});
