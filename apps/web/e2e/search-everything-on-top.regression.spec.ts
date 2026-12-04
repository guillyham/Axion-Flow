// Regression: the results of Buscar em tudo opened under the open task tabs, which hid their
// first rows. The field is centred with a transform, which makes it a stacking layer of its own at
// level 0, and the tab strip comes later in the page, so its tabs were painted over the results.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

test('the search results are drawn over the open task tabs', async ({ page }) => {
  await logIn(page, seed.userA);
  // Enough open tabs to run under the middle of the top bar, where the results open.
  const opened: { number: number; title: string }[] = [];
  for (let index = 1; index <= 6; index++) {
    opened.push(
      await postJson(page, '/api/v1/tasks', {
        boardId: seed.boardId,
        title: `Busca por cima das abas ${index}`,
      }),
    );
  }
  const taskTabs = opened.map((created) => created.number);
  const saved = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs },
  });
  expect(saved.ok()).toBe(true);
  const task = opened[opened.length - 1]!;
  await page.goto(`/tasks/${task.number}`);
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`#${task.number}`) })).toBeVisible();

  await page
    .getByRole('banner')
    .getByRole('combobox', { name: 'Buscar em tudo' })
    .fill('Busca por cima');
  const option = page
    .getByRole('listbox', { name: 'Resultados da busca' })
    .getByRole('option', { name: new RegExp(`#${task.number}`) })
    .first();
  await expect(option).toBeVisible();

  // Whatever is drawn at the middle of each edge of the panel must belong to the panel.
  const listbox = page.getByRole('listbox', { name: 'Resultados da busca' });
  const isOnTop = await listbox.evaluate((list) => {
    const panel = list.closest('.search-everything__panel') ?? list;
    const box = panel.getBoundingClientRect();
    const points = [
      [box.left + box.width / 2, box.top + 4],
      [box.left + 8, box.top + 20],
      [box.right - 8, box.top + 20],
      [box.left + box.width / 2, box.top + box.height / 2],
    ];
    return points.every(([x, y]) => panel.contains(document.elementFromPoint(x!, y!)));
  });
  expect(isOnTop).toBe(true);
});
