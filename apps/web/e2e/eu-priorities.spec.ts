// Eu › Tarefas para mim › Por prioridade: dragging a task's number changes the person's own order,
// and the order is still there after a reload (the owner's report, 2026-12-03: it was lost). A
// person of its own, so no other spec's list is reordered.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

type Task = { number: number; title: string };

/** A new member on the seeded board, with three tasks of their own due one day after another. */
async function personWithThreeTasks(page: Page) {
  const suffix = Date.now().toString(36);
  const person = {
    username: `prioridades-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Prioridades ${suffix}`,
  };
  await logIn(page, seed.userA);
  const created = await postJson<{ id: string }>(page, '/api/v1/users', {
    ...person,
    role: 'member',
  });
  await postJson(page, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  const tasks: Task[] = [];
  for (const [index, title] of ['Primeira', 'Segunda', 'Terceira'].entries()) {
    tasks.push(
      await postJson<Task>(page, '/api/v1/tasks', {
        boardId: seed.boardId,
        title: `${title} prioridade ${suffix}`,
        assigneeIds: [created.id],
        desiredDueAt: `2030-01-0${index + 1}T15:00:00.000Z`,
      }),
    );
  }
  await page.request.post('/api/v1/auth/logout');
  return { person, tasks };
}

function myTasks(page: Page): Locator {
  return page.getByRole('list', { name: 'Tarefas para mim' });
}

/** The task titles in the order the list shows them. */
async function shownTitles(page: Page): Promise<string[]> {
  return myTasks(page).getByRole('listitem').locator('.eu-row__name').allInnerTexts();
}

function priorityHandle(page: Page, task: Task): Locator {
  return myTasks(page).getByRole('button', { name: `Mudar a prioridade da tarefa ${task.number}` });
}

/** Drags `task`'s number onto `target`'s place with the pointer, in small steps as a hand would. */
async function dragNumber(page: Page, task: Task, target: Task) {
  const from = (await priorityHandle(page, task).boundingBox())!;
  const to = (await priorityHandle(page, target).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 4, { steps: 15 });
  await page.mouse.up();
}

test('dragging a task’s number to the top keeps the new order after a reload', async ({ page }) => {
  const { person, tasks } = await personWithThreeTasks(page);
  const [first, second, third] = tasks as [Task, Task, Task];
  await logIn(page, person);
  await page.goto('/eu');
  // Nothing saved yet: by due date.
  await expect.poll(() => shownTitles(page)).toEqual([first.title, second.title, third.title]);

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me/task-priorities') &&
      response.request().method() === 'PUT',
  );
  await dragNumber(page, third, first);

  // The drag shows at once, and the number is now 1.
  await expect.poll(() => shownTitles(page)).toEqual([third.title, first.title, second.title]);
  await expect(priorityHandle(page, third)).toHaveText('1');
  expect((await saved).ok()).toBe(true);

  await page.reload();

  await expect.poll(() => shownTitles(page)).toEqual([third.title, first.title, second.title]);
  await expect(priorityHandle(page, third)).toHaveText('1');
  const stored = await getJson<{ taskNumbers: number[] }>(page, '/api/v1/me/task-priorities');
  expect(stored.taskNumbers).toEqual([third.number, first.number, second.number]);
});

test('the task whose play is running is always first, over the saved order', async ({ page }) => {
  const { person, tasks } = await personWithThreeTasks(page);
  const [first, second, third] = tasks as [Task, Task, Task];
  await logIn(page, person);
  await page.goto('/eu');
  await expect.poll(() => shownTitles(page)).toEqual([first.title, second.title, third.title]);

  await myTasks(page)
    .getByRole('button', { name: `Dar play na tarefa ${third.number}` })
    .click();

  await expect.poll(() => shownTitles(page)).toEqual([third.title, first.title, second.title]);
  await expect(priorityHandle(page, third)).toHaveText('1');
  // Still first after a reload: the play is still running.
  await page.reload();
  await expect.poll(() => shownTitles(page)).toEqual([third.title, first.title, second.title]);
  await myTasks(page)
    .getByRole('button', { name: `Pausar a tarefa ${third.number}` })
    .click();
});
