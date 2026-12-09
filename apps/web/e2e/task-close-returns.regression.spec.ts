// Regression (owner report 2026-12-09): open Eu, open task N from it, close the task, and you
// landed on the board. Closing a task's tab now goes back to the screen it was opened from, as it
// was: Eu on the same sub-tab with its situation, search, order, direction and scroll; the same
// for Empresa › Tarefas (its view is in its address) and a board. Tabs with no origin still close
// to their neighbour (tabs.spec.ts).
import { expect, test, type Page } from '@playwright/test';
import { findInColumn } from './support/board.js';
import { pickIn, pickerField } from './support/pickers.js';
import { logIn, people, postTask, seed } from './support/session.js';

// Unique per run: the e2e users are shared, and a repeated run must not find the last one's tasks.
const TITLE = `Volta ao Eu ${Date.now().toString(36)}`;
const TASK_COUNT = 16;

type Task = { number: number; title: string };

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const response = await page.request.patch('/api/v1/me/preferences', { data });
  expect(response.ok()).toBe(true);
}

const strip = (page: Page) => page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });

async function closeTab(page: Page, number: number): Promise<void> {
  await strip(page)
    .getByRole('button', { name: `Fechar a aba da tarefa ${number}`, exact: true })
    .click();
}

const listScroll = (page: Page) =>
  page.locator('[data-remember-scroll="eu-list"]').evaluate((element) => element.scrollTop);

let tasks: Task[] = [];

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  tasks = [];
  for (let index = 1; index <= TASK_COUNT; index += 1) {
    const day = String(index).padStart(2, '0');
    tasks.push(
      await postTask<Task>(page, {
        boardId: seed.boardId,
        title: `${TITLE} ${day}`,
        assigneeIds: [ana.id],
        desiredDueAt: `2027-04-${day}T15:00:00.000Z`,
      }),
    );
  }
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [], boardId: seed.boardId });
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { taskTabs: [] });
  await page.close();
});

test('a task opened from Eu closes back to Eu, with its sub-tab, filters, order, search and scroll', async ({
  page,
}) => {
  // Another tab is open already: closing still goes back to Eu, not to it.
  const other = tasks[0]!;
  await page.goto(`/tasks/${other.number}`);
  await expect(page.getByRole('heading', { level: 1, name: other.title })).toBeVisible();

  await page.goto('/eu');
  await page.getByRole('tab', { name: /^Que criei/ }).click();
  const filters = page.locator('.eu-filters');
  await pickIn(filters, 'Situação', 'Todas');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(TITLE);
  await pickIn(filters, 'Ordenar', 'Data de entrega');
  // Turned around from its usual newest first, so the direction has to come back too.
  await filters.getByRole('button', { name: 'Decrescente', exact: true }).click();
  const list = page.getByRole('list', { name: 'Que criei' });
  await expect(list.getByRole('listitem').first()).toContainText(`${TITLE} 01`);
  await expect(list.getByRole('listitem')).toHaveCount(TASK_COUNT);
  // The search reaches the address once typing pauses.
  await expect(page).toHaveURL(/search=/);

  const target = tasks[TASK_COUNT - 3]!;
  const row = list.getByRole('link', { name: `#${target.number} ${target.title}` });
  await row.scrollIntoViewIfNeeded();
  await list.evaluate((element) => element.scrollBy(0, 40));
  const scrolled = await listScroll(page);
  expect(scrolled, 'the list should be scrolled to reach the task').toBeGreaterThan(0);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.number}$`));

  await closeTab(page, target.number);

  await expect(page).toHaveURL(/\/eu\?/);
  await expect(page.getByRole('tab', { name: /^Que criei/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(pickerField(filters, 'Situação')).toContainText('Todas');
  await expect(pickerField(filters, 'Ordenar')).toContainText('Data de entrega');
  await expect(filters.getByRole('button', { name: 'Crescente', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Buscar nas suas tarefas' })).toHaveValue(TITLE);
  await expect(list.getByRole('listitem').first()).toContainText(`${TITLE} 01`);
  await expect.poll(() => listScroll(page)).toBe(scrolled);
  // The tab strip is as it was, without the closed task.
  await expect(
    strip(page).getByRole('link', { name: new RegExp(`^#${other.number} `) }),
  ).toBeVisible();
  await expect(
    strip(page).getByRole('link', { name: new RegExp(`^#${target.number} `) }),
  ).toHaveCount(0);
});

test('a task opened from Empresa › Tarefas closes back to the list as it was', async ({ page }) => {
  const address = `/tarefas?search=${encodeURIComponent(TITLE)}&sort=title&direction=desc`;
  await page.goto(address);
  const target = tasks[5]!;
  await page.locator('tbody tr').getByRole('link', { name: target.title }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.number}$`));

  await closeTab(page, target.number);

  await expect(page).toHaveURL(new RegExp(`/tarefas\\?.*search=`));
  await expect(page).toHaveURL(/direction=desc/);
  await expect(page.locator('tbody tr').first()).toContainText(`${TITLE} ${TASK_COUNT}`);
});

test('a task opened from a board closes back to that board', async ({ page }) => {
  const target = tasks[4]!;
  await page.goto(`/boards/${seed.boardId}`);
  await findInColumn(page, 'Backlog', target.number);
  await page.getByRole('main').getByRole('link', { name: target.title }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.number}$`));

  await closeTab(page, target.number);

  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
});

test('going elsewhere and back through the strip keeps where the task came from', async ({
  page,
}) => {
  const target = tasks[1]!;
  await page.goto('/eu');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(target.title);
  await page
    .getByRole('list', { name: 'Tarefas para mim' })
    .getByRole('link', { name: `#${target.number} ${target.title}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.number}$`));
  await strip(page).getByRole('link', { name: seed.boardName }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await strip(page)
    .getByRole('link', { name: new RegExp(`^#${target.number} `) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.number}$`));

  await closeTab(page, target.number);

  await expect(page).toHaveURL(/\/eu\?search=/);
  await expect(page.getByRole('textbox', { name: 'Buscar nas suas tarefas' })).toHaveValue(
    target.title,
  );
});

test('a task with no recorded origin still closes to the board, as before', async ({ page }) => {
  const target = tasks[3]!;
  await page.goto(`/tasks/${target.number}`);
  await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible();

  await closeTab(page, target.number);

  await expect(page).toHaveURL(/\/boards/);
});
