// Regression: Registro's filter chips (task.dc.html: outlined pills, 28px, the chosen one filled)
// and the board filter sidebar's active-filter chips both used the class `filter-chip`. The
// sidebar's rule loads later, so every Registro chip came out as a short blue-tinted pill and the
// chosen one could no longer be told from the rest.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

test('Registro’s filter chips are outlined pills, not the board sidebar’s blue chips', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tarefa para ver o Registro',
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Registro/ }).click();

  const filters = page.getByRole('group', { name: 'Mostrar no registro' });
  const unchosen = filters.getByRole('button', { name: 'Etapas' });
  await expect(unchosen).toHaveAttribute('aria-pressed', 'false');
  await expect(unchosen).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(unchosen).toHaveCSS('height', '28px');
});
