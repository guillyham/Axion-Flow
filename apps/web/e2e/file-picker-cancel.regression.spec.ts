// Regression: closing the file picker without choosing a file (Cancelar) closed the whole new-task
// form. The file input fires a `cancel` event that bubbles, and the form's <dialog> took it for
// its own Esc. A dialog closes only when the dialog itself is cancelled (useModal).
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

test('cancelling the file picker keeps the new-task form open', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();

  // What the browser does when the person closes its file picker without a file.
  await form
    .locator('input[type="file"]')
    .dispatchEvent('cancel', { bubbles: true, cancelable: false });

  await expect(form).toBeVisible();
  // Esc still closes the form.
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
});
