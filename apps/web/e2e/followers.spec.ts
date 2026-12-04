// Seguidores: someone may follow a task on a board they cannot see. They find it in Eu › Que sigo,
// open it, and read it; the Quadro row names its board with no link into it, and the board itself
// stays out of reach (404 through the API). The follower is added through the API here: the
// Seguidores picker on the task screen has its own spec.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

const password = 'uma-senha-longa-e2e';
const stamp = Date.now().toString(36);

test('a member follows a task on a board they cannot see, opens it from Eu › Que sigo, and gets no board link', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const follower = await postJson<{ id: string; username: string; name: string }>(
    page,
    '/api/v1/users',
    {
      username: `seguidora-e2e-${stamp}`,
      name: `Selma Seguidora ${stamp}`,
      role: 'member',
      password,
    },
  );
  const boardName = `Quadro fechado e2e ${stamp}`;
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: boardName });
  const task = await postJson<{ number: number; title: string }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: `Tarefa seguida e2e ${stamp}`,
  });
  await postJson(page, `/api/v1/tasks/${task.number}/followers`, { userId: follower.id });

  const theirs = await (await browser.newContext()).newPage();
  await logIn(theirs, { username: follower.username, password, name: follower.name });
  await theirs.goto('/eu');
  await theirs.getByRole('tab', { name: /^Que sigo/ }).click();
  const followed = theirs.getByRole('list', { name: 'Que sigo' });
  // A title in Eu puts the task in the tab strip; the strip opens it.
  await followed.getByRole('button', { name: `#${task.number} ${task.title}` }).click();
  await theirs
    .getByRole('navigation', { name: 'Quadro e tarefas abertas' })
    .getByRole('link', { name: `#${task.number} ${task.title}` })
    .click();

  const summary = theirs.getByRole('region', { name: 'Resumo da tarefa' });
  await expect(summary).toContainText(boardName);
  await expect(theirs.getByRole('link', { name: `Quadro: ${boardName}` })).toHaveCount(0);
  const boardRead = await theirs.request.get(`/api/v1/boards/${board.id}`);
  expect(boardRead.status()).toBe(404);
  await theirs.close();
});
