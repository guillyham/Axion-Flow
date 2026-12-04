// The mini task window's side panel (owner request 2026-12-03: "on mini window, add a
// colapse/expand button for the side bar"). In a window wide enough to show the details column
// beside the description, a button on the column's left edge collapses it, so the description
// takes the whole width, and brings it back. The choice is kept per person in this browser, like
// the windows themselves. Screenshots, dark and light, in e2e/screenshots/mini-window-side-panel/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { getJson, logIn, postJson, seed } from './support/session.js';

const TITLE = 'Painel lateral da mini janela e2e';
/** Wide enough for the details column beside the description (MiniTaskWindow STACKED_WIDTH). */
const WIDE_WINDOW = { x: 200, y: 120, width: 960, height: 640 };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/mini-window-side-panel/${name}.png`, import.meta.url));

const miniWindow = (page: Page, number: number) =>
  page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });

/** A task, shown in one wide mini window (the windows are kept in this browser, per person). */
async function openWideMiniWindow(page: Page): Promise<number> {
  const { number } = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: TITLE,
  });
  const me = await getJson<{ id: string }>(page, '/api/v1/auth/me');
  await page.evaluate(
    ({ userId, window }) => {
      localStorage.setItem(`rr.miniWindows.${userId}`, JSON.stringify([window]));
      localStorage.removeItem(`rr.miniWindows.sidePanelCollapsed.${userId}`);
    },
    { userId: me.id, window: { number, ...WIDE_WINDOW } },
  );
  await page.goto(`/boards/${seed.boardId}`);
  await expect(miniWindow(page, number).getByRole('heading', { level: 1 })).toHaveText(TITLE);
  return number;
}

const descriptionWidth = async (page: Page, number: number) =>
  (await miniWindow(page, number).locator('.task-screen__main').boundingBox())!.width;

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await page.close();
});

test('the side panel collapses, the description widens, and it stays so after a reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await openWideMiniWindow(page);
  const window = miniWindow(page, number);
  const details = window.getByRole('complementary', { name: 'Detalhes da tarefa' });
  await expect(details).toBeVisible();
  const before = await descriptionWidth(page, number);
  await page.screenshot({ path: screenshot('expanded-dark') });

  const collapse = window.getByRole('button', { name: 'Recolher o painel lateral' });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await collapse.click();
  await expect(details).toBeHidden();
  await expect.poll(() => descriptionWidth(page, number)).toBeGreaterThan(before + 300);
  await page.screenshot({ path: screenshot('collapsed-dark') });

  await page.reload();
  await expect(window.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await expect(details).toBeHidden();
  const expand = window.getByRole('button', { name: 'Mostrar o painel lateral' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  expect(await descriptionWidth(page, number)).toBeGreaterThan(before + 300);

  // Light theme: the button keeps a visible edge on the window.
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await expect(expand).toBeVisible();
  await page.screenshot({ path: screenshot('collapsed-light') });

  await expand.click();
  await expect(details).toBeVisible();
  await expect.poll(() => descriptionWidth(page, number)).toBeCloseTo(before, 0);
  await page.screenshot({ path: screenshot('expanded-light') });

  await window.locator('.mini-window__bar').focus();
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);
});
