// Regression: the Alocados pickers offered only the board's people list, so a company admin who
// sees every board, or a member of one of its teams, could not be assigned. They now offer
// everyone who sees the board (`GET /boards/:id/people`, `activePeopleWhoSeeBoard`). Ana, the
// admin, is taken off the board's people list here and must still be offered, in the board's bulk
// "Adicionar alocados" and in the new-task form's Alocados.
import { expect, test, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { logIn, people, postJson, seed } from './support/session.js';

const stamp = Date.now().toString(36);
const boardName = `Alocados de quem vê e2e ${stamp}`;
const taskTitle = `Tarefa para a admin ${stamp}`;

let boardId = '';
let taskNumber = 0;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: boardName });
  boardId = board.id;
  // Someone else runs the board, so Ana can leave its people list and stays only as admin.
  await postJson(page, `/api/v1/boards/${boardId}/members`, { userId: marcio.id, isAdmin: true });
  const removed = await page.request.delete(`/api/v1/boards/${boardId}/members/${ana.id}`);
  expect(removed.status(), 'Ana off the people list').toBe(204);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId,
    title: taskTitle,
  });
  taskNumber = task.number;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Visiting a board makes it the person's board tab; give the other specs back the seeded one.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { boardId: seed.boardId } });
  await page.close();
});

async function anaName(page: Page): Promise<string> {
  return (await people(page)).ana.name;
}

test('bulk Adicionar alocados offers the admin who is not on the board people list', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const name = await anaName(page);
  await page.goto(`/boards/${boardId}`);
  const card = page.getByRole('article', { name: `#${taskNumber} ${taskTitle}` });
  await card.hover();
  await card.getByRole('checkbox', { name: `Selecionar a tarefa ${taskNumber}` }).check();
  const bar = page.getByRole('toolbar', { name: '1 tarefa selecionada' });
  await bar.getByRole('button', { name: 'Alocados' }).click();
  await page.getByRole('menuitem', { name: 'Adicionar alocados' }).click();
  const dialog = page.getByRole('dialog', { name: 'Adicionar alocados' });
  await expect(dialog.getByRole('checkbox', { name })).toBeVisible();
});

test('new-task Alocados offers the admin who is not on the board people list', async ({ page }) => {
  await logIn(page, seed.userA);
  const name = await anaName(page);
  await page.goto(`/boards/${boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  // Alocados is in the Fluxo column's first step, shown once a type is chosen.
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await form.getByRole('button', { name: /^Alocados/ }).click();
  await expect(form.getByRole('checkbox', { name })).toBeVisible();
});
