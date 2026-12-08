// The owner could not reach the last people of a Tarefas encadeadas step's "Quem faz" list
// (2026-12-04): the list ran past the bottom of the window and did not scroll, so whoever was
// below the fold could not be picked. The list must stay inside the window and scroll inside to
// its last person. Since the owner rule of 2026-12-08 it also opens below its button, never over
// it, whatever room is left. Runs on the isolated e2e server and its throwaway database.
import { expect, test } from '@playwright/test';
import {
  createPerson,
  getJson,
  logIn,
  postJson,
  postTask,
  seed,
  typeId,
} from './support/session.js';

type Board = { id: string };
type Task = { number: number };

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

test('a step’s Quem faz list near the window’s bottom opens below, stays in the window and scrolls to its last person', async ({
  page,
}) => {
  const label = `lista curta ${Date.now()}`;
  const ownType = (
    await postJson<{ id: string }>(page, '/api/v1/task-types', { name: `Análise ${label}` })
  ).id;
  const review = await typeId(page, 'Revisar o código');
  // Ten more people on the board than the seed has: a list taller than its 280-pixel style cap.
  const stamp = Date.now().toString(36);
  const added: { id: string }[] = [];
  for (let index = 1; index <= 10; index += 1) {
    added.push(
      await createPerson<{ id: string }>(page, {
        username: `lista-curta-${index}-${stamp}`,
        name: `Pessoa ${index} ${stamp}`,
        role: 'member',
        password: 'uma-senha-longa-e2e',
      }),
    );
  }
  const { items } = await getJson<{ items: { id: string }[] }>(page, '/api/v1/users?limit=100');
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Quadro ${label}`,
    memberIds: [...items, ...added].map((person) => person.id),
  });
  const put = await page.request.put(`/api/v1/boards/${board.id}/chain-rules`, {
    data: {
      rules: [
        { triggerTypeId: ownType, followups: [{ typeId: review, maxDurationMinutes: null }] },
      ],
    },
  });
  expect(put.ok()).toBe(true);
  const main = await postTask<Task>(page, {
    boardId: board.id,
    title: 'Quem faz numa janela baixa',
    typeId: ownType,
    applyChainRule: true,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  // As the owner had it: the task's window over its board.
  await page.goto(`/boards/${board.id}?task=${main.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  const button = chain.getByRole('button', { name: 'Quem faz Revisar o código: ninguém ainda' });
  // Near the window's bottom: the case that ran off the window, and that once opened upwards.
  await button.evaluate((element) => element.scrollIntoView({ block: 'end' }));
  await button.click();
  const list = page.locator('.chain__people');
  await expect(list).toContainText('Disponível');
  expect(await list.getByRole('radio').count()).toBeGreaterThan(10);

  const listBox = (await list.boundingBox())!;
  const buttonBox = (await button.boundingBox())!;
  expect(listBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(800);
  // The mouse wheel over the list scrolls it, down to the last person.
  await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
  for (let turn = 0; turn < 10; turn += 1) await page.mouse.wheel(0, 200);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(list.getByRole('radio').last()).toBeInViewport();
});
