// Regression (coordinator's walk 2026-11-29): on a board whose columns are wider than the window,
// the whole page (top bar included) could be scrolled sideways. Each column's count has a
// visually hidden "N tarefas" (position: absolute); the board's scroller was not positioned, so
// that text escaped it and made the page as wide as the last column. Only the board scrolls.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

type Board = { id: string };

test('a board wider than the window scrolls inside itself, never the page', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Quadro largo e2e' });
  for (const name of ['Fazer', 'Revisão', 'Teste', 'Homologação', 'Publicar', 'Validar']) {
    await postJson(page, `/api/v1/boards/${board.id}/stages`, { name });
  }

  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole('heading', { name: 'Validar' })).toBeAttached();

  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    window: window.innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.window);
});
