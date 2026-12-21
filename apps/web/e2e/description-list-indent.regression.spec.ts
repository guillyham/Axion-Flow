// Regression (owner, 2026-12-21): in a numbered list with lettered items under it, Shift+Tab on a
// lettered item and then Tab left the letters after it one level deeper. Tab now puts the list
// back as it was.
import { expect, test } from '@playwright/test';
import { getJson, logIn, postTask, seed } from './support/session.js';

const LIST =
  '<ol><li><p>Primeiro</p><ol>' +
  '<li><p>Letra a</p></li><li><p>Letra b</p></li><li><p>Letra c</p></li>' +
  '</ol></li><li><p>Segundo</p></li></ol>';

test('Shift+Tab then Tab on a lettered item leaves the list as it was', async ({ page }) => {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Lista recuada e2e',
    description: LIST,
  });
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  const text = screen.getByRole('textbox', { name: 'Descrição da tarefa' });
  const toolbar = screen.getByRole('toolbar', { name: 'Formatação da descrição' });
  // The editor takes the reading view's place: a click before then lands nowhere.
  await expect(toolbar).toBeVisible();
  await expect(text).toBeFocused();
  await text.getByText('Letra a').click();
  await page.keyboard.press('End');

  await page.keyboard.press('Shift+Tab');
  await expect(text.locator('> ol > li')).toHaveCount(3);
  await page.keyboard.press('Tab');

  await expect(text.locator('> ol > li')).toHaveCount(2);
  await expect(text.locator('> ol > li > ol > li')).toHaveCount(3);
  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await getJson<{ description: string | null }>(page, `/api/v1/tasks/${task.number}`))
          .description,
    )
    .toBe(LIST);
});
