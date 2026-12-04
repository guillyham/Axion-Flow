// Regression: in the light theme the new-task form was drawn on the board columns' grey
// (--color-column), the only dialog that was not white. The user's rule for the light theme is
// white surfaces with outlines and shadows, like Configurações and the other dialogs.
import { expect, test } from '@playwright/test';
import { setTheme } from './support/prototype-task.js';
import { logIn, seed } from './support/session.js';

test('the new-task form is white in the light theme', async ({ page }) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  try {
    await page.goto(`/boards/${seed.boardId}`);
    // The top bar's button; the tab strip has another with the same name.
    await page.getByRole('button', { name: 'Nova tarefa' }).first().click();

    const form = page.getByRole('dialog', { name: 'Nova tarefa' });
    await expect(form).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } finally {
    await setTheme(page, 'dark');
  }
});
