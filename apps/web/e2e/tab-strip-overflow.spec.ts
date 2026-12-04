// The tab strip when it fills up: the count button (the list of all tabs) shows only while the
// tabs overflow the space they have, and there are no ‹ › scroll buttons. Screenshots at 1440×900,
// dark and light, with and without overflow, go to e2e/screenshots/tab-strip/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { findInColumn } from './support/board.js';
import { logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/tab-strip/${name}.png`, import.meta.url));

const FEW = 2;
const MANY = 9;

async function setPreferences(page: Page, preferences: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: preferences });
  expect(res.ok()).toBe(true);
}

type Created = { number: number; title: string };

async function createTasks(page: Page, prefix: string, count: number): Promise<Created[]> {
  const created: Created[] = [];
  for (let i = 1; i <= count; i++) {
    const title = `${prefix} número ${i}`;
    created.push(await postJson<Created>(page, '/api/v1/tasks', { boardId: seed.boardId, title }));
  }
  return created;
}

function stripOf(page: Page) {
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  return {
    strip,
    tabs: strip.getByRole('link', { name: /^#\d+ / }),
    countButton: strip.getByRole('button', { name: /^Ver todas as abas abertas/ }),
    currentTab: strip.locator('.task-tab--current'),
  };
}

/**
 * Opens a task from its card, which adds its tab, and goes back to the board. The card is looked
 * up through the column's search: the shared Backlog holds more than its first 30 by now.
 */
async function openTab(page: Page, { number, title }: Created): Promise<void> {
  await findInColumn(page, 'Backlog', number);
  await page.getByRole('main').getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await stripOf(page).strip.getByRole('link', { name: seed.boardName }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

async function closeFirstTab(page: Page): Promise<void> {
  await stripOf(page)
    .strip.getByRole('button', { name: /^Fechar a aba da tarefa/ })
    .first()
    .click();
}

/** How many pixels of tabs do not fit in the room they are given. */
function hiddenWidth(page: Page): Promise<number> {
  return page.locator('.tab-strip__tabs').evaluate((el) => el.scrollWidth - el.clientWidth);
}

async function shootBothThemes(page: Page, name: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await setPreferences(page, { theme });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(stripOf(page).tabs.first()).toBeVisible();
    await expect(stripOf(page).strip).not.toContainText('Carregando');
    await page.screenshot({ path: screenshot(`${name}-${theme}`) });
  }
}

test('the count button shows only while the tabs overflow, and there are no ‹ › buttons', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  const created = await createTasks(page, 'Aba que enche a faixa', MANY);
  const titles = created.map((t) => t.title);
  await setPreferences(page, { boardId: seed.boardId, taskTabs: [], theme: 'dark' });
  await page.goto(`/boards/${seed.boardId}`);
  const { strip, tabs, countButton, currentTab } = stripOf(page);
  const scrollButtons = strip.getByRole('button', { name: /^Rolar abas/ });

  // A few tabs fit: no count button.
  for (const task of created.slice(0, FEW)) await openTab(page, task);
  await expect(tabs).toHaveCount(FEW);
  await expect(countButton).toHaveCount(0);
  await expect(scrollButtons).toHaveCount(0);
  await shootBothThemes(page, 'fits');

  // Opening more until they overflow brings it up, and its list holds every tab.
  for (const task of created.slice(FEW)) await openTab(page, task);
  await expect(tabs).toHaveCount(MANY);
  await expect(countButton).toHaveAccessibleName(`Ver todas as abas abertas (${MANY})`);
  await expect(scrollButtons).toHaveCount(0);
  await countButton.click();
  const list = page.getByRole('group', { name: 'Todas as abas abertas' });
  await expect(list.getByRole('link')).toHaveCount(MANY);
  await page.keyboard.press('Escape');

  // A hidden tab picked from the list is scrolled into view.
  await countButton.click();
  await list.getByRole('link', { name: new RegExp(titles[MANY - 1]!) }).click();
  await expect(currentTab).toContainText(titles[MANY - 1]!);
  await expect(currentTab).toBeInViewport({ ratio: 0.99 });
  await shootBothThemes(page, 'overflow');
  await expect(currentTab).toBeInViewport({ ratio: 0.99 });

  // Closing tabs until the rest fit takes the button away again.
  for (let open = MANY; open > FEW; open--) {
    await closeFirstTab(page);
    await expect(tabs).toHaveCount(open - 1);
  }
  await expect(countButton).toHaveCount(0);

  await setPreferences(page, { taskTabs: [] });
  await context.close();
});

test('a window resize shows and hides the count button', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  const created = await createTasks(page, 'Aba que muda de largura', 3);
  const numbers = created.map((task) => task.number);
  await setPreferences(page, { boardId: seed.boardId, taskTabs: numbers, theme: 'dark' });
  await page.goto(`/tasks/${numbers[0]}`);
  const { strip, tabs, countButton } = stripOf(page);
  await expect(tabs).toHaveCount(3);
  await expect(strip).not.toContainText('Carregando');
  await expect(countButton).toHaveCount(0);

  await page.setViewportSize({ width: 800, height: 900 });
  await expect(countButton).toBeVisible();

  // Room for every tab only once the button itself is gone: it must still go away.
  const missing = await hiddenWidth(page);
  await page.setViewportSize({ width: 800 + missing - 5, height: 900 });
  await expect(countButton).toHaveCount(0);
  await expect.poll(() => hiddenWidth(page)).toBeLessThanOrEqual(0);

  await setPreferences(page, { taskTabs: [] });
  await context.close();
});

// The user removed the strip's dashed + (2026-11-29): new tasks start from the top bar's
// Nova tarefa, which stays.
test('away from the board the strip has no + for a new task; the top bar keeps Nova tarefa', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  const [task] = await createTasks(page, 'Aba sem mais', 1);
  await setPreferences(page, { boardId: seed.boardId, taskTabs: [] });

  await page.goto(`/tasks/${task!.number}`);
  await expect(page.getByRole('heading', { name: task!.title })).toBeVisible();

  await expect(stripOf(page).strip.getByRole('button', { name: 'Nova tarefa' })).toHaveCount(0);
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }),
  ).toBeVisible();
  // Leave the shared user without task tabs, as the next specs expect.
  await setPreferences(page, { taskTabs: [] });
  await context.close();
});
