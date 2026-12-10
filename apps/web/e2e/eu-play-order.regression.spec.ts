// Regression (owner, 2026-12-09): Eu › Tarefas para mim › Por prioridade. Play on task 5 makes it
// number 1 at once, and pause puts it back at 5; the saved order changes only by dragging. The
// list used to wait for the server's answer and the running timer read after it, which on a busy
// server took seconds, and a drag made while a play ran saved the running task as number 1. The
// timer requests are held here until the test lets them through, as a slow server would.
// The list also draws grey rows while its tasks are on their way, never "Nenhuma tarefa aqui.".
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createPerson, getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

/** A new member on the seeded board with five tasks of their own, due one day after another. */
async function personWithFiveTasks(page: Page) {
  const suffix = Date.now().toString(36);
  const person = {
    username: `play-ordem-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Play Ordem ${suffix}`,
  };
  await logIn(page, seed.userA);
  const created = await createPerson<{ id: string }>(page, { ...person, role: 'member' });
  await postJson(page, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  const tasks: Task[] = [];
  for (let index = 1; index <= 5; index++) {
    tasks.push(
      await postTask<Task>(page, {
        boardId: seed.boardId,
        title: `Tarefa ${index} da ordem ${suffix}`,
        assigneeIds: [created.id],
        desiredDueAt: `2030-01-0${index}T15:00:00.000Z`,
      }),
    );
  }
  await page.request.post('/api/v1/auth/logout');
  return { person, tasks };
}

function myTasks(page: Page): Locator {
  return page.getByRole('list', { name: 'Tarefas para mim' });
}

async function shownTitles(page: Page): Promise<string[]> {
  return myTasks(page).getByRole('listitem').locator('.eu-row__name').allInnerTexts();
}

function priorityHandle(page: Page, task: Task): Locator {
  return myTasks(page).getByRole('button', { name: `Mudar a prioridade da tarefa ${task.number}` });
}

/** Holds every request to `pattern` until `release()`: a server that has not answered yet. */
async function holdRequests(page: Page, pattern: string) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(pattern, async (route: Route) => {
    await released;
    await route.continue();
  });
  return { release: () => release() };
}

const titlesOf = (tasks: Task[], order: number[]) => order.map((index) => tasks[index - 1]!.title);

test('play makes task 5 number 1 before the server answers, and pause puts it back at 5', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const fifth = tasks[4]!;
  await logIn(page, person);
  await page.goto('/eu');
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));

  const start = await holdRequests(page, '**/timer/start');
  await myTasks(page)
    .getByRole('button', { name: `Dar play na tarefa ${fifth.number}` })
    .click();

  // The server has not answered: the row moved already, and its number is 1.
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [5, 1, 2, 3, 4]));
  await expect(priorityHandle(page, fifth)).toHaveText('1');
  const started = page.waitForResponse((response) => response.url().endsWith('/timer/start'));
  start.release();
  expect((await started).ok()).toBe(true);
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [5, 1, 2, 3, 4]));

  const pause = await holdRequests(page, '**/timer/pause');
  await myTasks(page)
    .getByRole('button', { name: `Pausar a tarefa ${fifth.number}` })
    .click();

  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  await expect(priorityHandle(page, fifth)).toHaveText('5');
  const paused = page.waitForResponse((response) => response.url().endsWith('/timer/pause'));
  pause.release();
  expect((await paused).ok()).toBe(true);
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  // Play and pause saved no order.
  const stored = await getJson<{ taskNumbers: number[] }>(page, '/api/v1/me/task-priorities');
  expect(stored.taskNumbers).toEqual([]);
});

test('a drag while a play runs keeps the running task in its own place', async ({ page }) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const [first, second, third] = tasks as [Task, Task, Task];
  await logIn(page, person);
  await page.goto('/eu');
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  await myTasks(page)
    .getByRole('button', { name: `Dar play na tarefa ${third.number}` })
    .click();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [3, 1, 2, 4, 5]));
  await expect(
    myTasks(page).getByRole('button', { name: `Pausar a tarefa ${third.number}` }),
  ).toBeVisible();

  // Task 2 dragged onto task 1's place, with the pointer in small steps as a hand would.
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me/task-priorities') &&
      response.request().method() === 'PUT',
  );
  const from = (await priorityHandle(page, second).boundingBox())!;
  const to = (await priorityHandle(page, first).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 4, { steps: 15 });
  await page.mouse.up();
  expect((await saved).ok()).toBe(true);

  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [3, 2, 1, 4, 5]));
  const stored = await getJson<{ taskNumbers: number[] }>(page, '/api/v1/me/task-priorities');
  expect(stored.taskNumbers).toEqual([2, 1, 4, 5].map((index) => tasks[index - 1]!.number));

  // Paused, task 3 goes back to its own place: after the two the person placed.
  await myTasks(page)
    .getByRole('button', { name: `Pausar a tarefa ${third.number}` })
    .click();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [2, 1, 4, 5, 3]));
});

test('the list shows grey rows, not "Nenhuma tarefa aqui.", until its tasks come', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  await logIn(page, person);
  const rows = await holdRequests(page, '**/api/v1/tasks/rows?**');
  // Owner, 2026-12-09: the list asks for rows (only what a row shows), never whole tasks or cards.
  const wideLists: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/tasks' || path === '/api/v1/tasks/cards') wideLists.push(path);
  });
  await page.goto('/eu');

  await expect(myTasks(page).locator('.eu-row--placeholder').first()).toBeVisible();
  await expect(myTasks(page)).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByText('Nenhuma tarefa aqui.')).toHaveCount(0);

  rows.release();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  await expect(myTasks(page).locator('.eu-row--placeholder')).toHaveCount(0);
  expect(wideLists).toEqual([]);
});
