// Regression (owner, 2026-12-04): on Eu a task's title always added its tab and stayed on Eu,
// whatever "Ao abrir uma tarefa" said. The title is a link to the task now, as board cards are,
// so the navigation guard (task/TaskNavigationGuard.tsx) follows the person's choice there too.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

async function myNewTask(page: Page, title: string): Promise<Task> {
  const { ana } = await people(page);
  return postTask<Task>(page, {
    boardId: seed.boardId,
    title,
    assigneeIds: [ana.id],
  });
}

async function taskTabsOf(page: Page): Promise<number[]> {
  const me = await getJson<{ preferences: { taskTabs: number[] } }>(page, '/api/v1/auth/me');
  return me.preferences.taskTabs;
}

/**
 * Narrows Eu's list to the task. The specs share Ana, whose open tasks run past the list's first
 * page of 30, and a new task without a due date sorts last.
 */
async function searchEu(page: Page, task: Task): Promise<void> {
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(task.title);
}

/** The task's title in "Tarefas para mim", found by its tooltip, as a person points at it. */
const titleOf = (page: Page, task: Task) =>
  page
    .getByRole('list', { name: 'Tarefas para mim' })
    .getByTitle('Abrir em uma aba')
    .filter({ hasText: task.title });

// The specs share Ana: give the next ones back the defaults this spec changes.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [], boardId: seed.boardId });
  await page.close();
});

test('on Eu, with Ir para a aba da tarefa, a title goes to the task’s tab', async ({ page }) => {
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
  const task = await myNewTask(page, 'Eu: ir para a aba e2e');
  await page.goto('/eu');
  await searchEu(page, task);

  await titleOf(page, task).click();

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect.poll(() => taskTabsOf(page)).toContain(task.number);
});

test('on Eu, with Abrir a aba e continuar aqui, a title adds the tab and Eu stays', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
  const task = await myNewTask(page, 'Eu: continuar aqui e2e');
  await page.goto('/eu');
  await searchEu(page, task);

  await titleOf(page, task).click();

  await expect.poll(() => taskTabsOf(page)).toContain(task.number);
  // Still on Eu, with the search kept in the address.
  await expect(page).toHaveURL(/\/eu(\?.*)?$/);
});
