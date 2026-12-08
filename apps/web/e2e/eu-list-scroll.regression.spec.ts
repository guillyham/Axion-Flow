// Regression (owner's report, 2026-12-08): Eu › Tarefas para mim could not scroll. The list sits
// inside the shared filter layout (TaskListFilters), which did not pass the panel's height on, so
// the list grew past the screen and the page, which hides its overflow, cut the last rows off.
// The list must be the part that scrolls, and its last task must be reachable.
import { expect, test, type Page } from '@playwright/test';
import { createPerson, logIn, postJson, postTask, seed } from './support/session.js';

const TASK_COUNT = 14;

/** A new member on the seeded board with more tasks than a short window shows at once. */
async function personWithManyTasks(page: Page) {
  const suffix = Date.now().toString(36);
  const person = {
    username: `rolagem-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: `Rolagem ${suffix}`,
  };
  await logIn(page, seed.userA);
  const created = await createPerson<{ id: string }>(page, { ...person, role: 'member' });
  await postJson(page, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  for (let index = 1; index <= TASK_COUNT; index += 1) {
    await postTask(page, {
      boardId: seed.boardId,
      title: `Tarefa ${String(index).padStart(2, '0')} da rolagem ${suffix}`,
      assigneeIds: [created.id],
    });
  }
  await page.request.post('/api/v1/auth/logout');
  return person;
}

test('Tarefas para mim scrolls inside the list down to its last task', async ({ page }) => {
  const person = await personWithManyTasks(page);
  await page.setViewportSize({ width: 1440, height: 720 });
  await logIn(page, person);
  await page.goto('/eu');
  const list = page.getByRole('list', { name: 'Tarefas para mim' });
  await expect(list.getByRole('listitem')).toHaveCount(TASK_COUNT);

  // The list ends inside the window and scrolls its own rows.
  const listBox = (await list.boundingBox())!;
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(720);
  const overflow = await list.evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(overflow).toBeGreaterThan(0);

  // Scrolled to the end, the last task is fully on screen.
  await list.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  const lastRow = list.getByRole('listitem').last();
  const rowBox = (await lastRow.boundingBox())!;
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(720);
});
