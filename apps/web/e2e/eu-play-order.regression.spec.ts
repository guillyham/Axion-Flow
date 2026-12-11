// Regression (owner, 2026-12-09): Eu › Tarefas para mim › Por prioridade. Play on task 5 makes it
// number 1 at once. The list used to wait for the server's answer and the running timer read after
// it, which on a busy server took seconds. The timer requests are held here until the test lets
// them through, as a slow server would. What pause does is the person's choice (owner,
// 2026-12-10, "Ao dar play" / Meu perfil):
// - "Volta ao lugar": pause puts the task back at 5; the saved order changes only by dragging, and
//   a drag made while a play runs keeps the running task in its own place;
// - "Fica em primeiro" (the default): play saves the task as number 1, so it stays there.
// The list also draws grey rows while its tasks are on their way, never "Nenhuma tarefa aqui.".

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { pickerField, pickIn } from './support/pickers.js';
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

/** The person's own "Ao dar play" choice, saved as Meu perfil saves it. */
async function choosePriorityOnPlay(page: Page, priorityOnPlay: 'staysFirst' | 'returnsToPlace') {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { priorityOnPlay } });
  expect(res.ok()).toBe(true);
}

async function savedOrder(page: Page): Promise<number[]> {
  return (await getJson<{ taskNumbers: number[] }>(page, '/api/v1/me/task-priorities')).taskNumbers;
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

/**
 * Waits until the rows stopped sliding to their new places (useRowMoves). A handle measured on the
 * way is somewhere else when the mouse gets there: the press misses it and no drag starts.
 */
async function rowsAtRest(page: Page) {
  await myTasks(page).evaluate((list) =>
    Promise.all(list.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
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

test('Volta ao lugar: play makes task 5 number 1 at once, and pause puts it back at 5', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const fifth = tasks[4]!;
  await logIn(page, person);
  await choosePriorityOnPlay(page, 'returnsToPlace');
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

test('Volta ao lugar: a drag while a play runs keeps the running task in its own place', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const [first, second, third] = tasks as [Task, Task, Task];
  await logIn(page, person);
  await choosePriorityOnPlay(page, 'returnsToPlace');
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
  await rowsAtRest(page);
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

test('Fica em primeiro: play on task 5 makes it number 1, and after pause it stays 1', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const fifth = tasks[4]!;
  await logIn(page, person);
  await page.goto('/eu');
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  // The default, shown beside Ordenar.
  await expect(pickerField(page.locator('body'), 'Ao dar play')).toContainText('Fica em primeiro');

  const start = await holdRequests(page, '**/timer/start');
  await myTasks(page)
    .getByRole('button', { name: `Dar play na tarefa ${fifth.number}` })
    .click();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [5, 1, 2, 3, 4]));
  await expect(priorityHandle(page, fifth)).toHaveText('1');
  const started = page.waitForResponse((response) => response.url().endsWith('/timer/start'));
  start.release();
  expect((await started).ok()).toBe(true);
  // The play saved it first, as a drag would.
  await expect.poll(() => savedOrder(page)).toEqual([fifth.number]);

  await myTasks(page)
    .getByRole('button', { name: `Pausar a tarefa ${fifth.number}` })
    .click();
  await expect(
    myTasks(page).getByRole('button', { name: `Dar play na tarefa ${fifth.number}` }),
  ).toBeVisible();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [5, 1, 2, 3, 4]));
  await expect(priorityHandle(page, fifth)).toHaveText('1');

  // Still first after a reload: it is the saved order now.
  await page.reload();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [5, 1, 2, 3, 4]));
});

test('the choice beside Ordenar is saved for the person and changes what pause does', async ({
  page,
}) => {
  const { person, tasks } = await personWithFiveTasks(page);
  const fourth = tasks[3]!;
  await logIn(page, person);
  await page.goto('/eu');
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me/preferences') && response.request().method() === 'PATCH',
  );
  await pickIn(page.locator('body'), 'Ao dar play', 'Volta ao lugar');
  expect((await saved).ok()).toBe(true);
  const me = await getJson<{ preferences: { priorityOnPlay: string } }>(page, '/api/v1/auth/me');
  expect(me.preferences.priorityOnPlay).toBe('returnsToPlace');

  await page.reload();
  await expect(pickerField(page.locator('body'), 'Ao dar play')).toContainText('Volta ao lugar');
  await myTasks(page)
    .getByRole('button', { name: `Dar play na tarefa ${fourth.number}` })
    .click();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [4, 1, 2, 3, 5]));
  await myTasks(page)
    .getByRole('button', { name: `Pausar a tarefa ${fourth.number}` })
    .click();
  await expect.poll(() => shownTitles(page)).toEqual(titlesOf(tasks, [1, 2, 3, 4, 5]));
  expect(await savedOrder(page)).toEqual([]);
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
