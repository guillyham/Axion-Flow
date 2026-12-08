// A finished task (Entregue or Abortada) is read-only until it is reopened, and each reopening asks
// why (packages/db/src/editability.ts, components/ReopenPrompt.tsx): the description loses its
// Editar pencil for a quiet "Tarefa finalizada. Reabra para editar." with Reabrir; Reabrir, the
// stage stepper and a drag out of a done column on the board ask the reason; Registro shows it.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { findInColumn } from './support/board.js';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Stage = { id: string; name: string; timeBehaviour: string };
type Task = { number: number; stageId: string; isLocked: boolean };

async function stages(page: Page): Promise<Stage[]> {
  return (await getJson<{ stages: Stage[] }>(page, `/api/v1/boards/${seed.boardId}`)).stages;
}

async function stageId(page: Page, name: string): Promise<string> {
  return (await stages(page)).find((stage) => stage.name === name)!.id;
}

/** A new task of the seeded board, delivered (in Entregue). */
async function deliveredTask(page: Page, title: string): Promise<number> {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title,
    description: '<p>O que foi entregue</p>',
  });
  await postJson(page, `/api/v1/tasks/${number}/move`, {
    stageId: await stageId(page, 'Entregue'),
  });
  return number;
}

async function taskOf(page: Page, number: number): Promise<Task> {
  return getJson<Task>(page, `/api/v1/tasks/${number}`);
}

function reopenDialog(page: Page, number: number): Locator {
  return page.getByRole('dialog', { name: `Reabrir a tarefa #${number}` });
}

/** Drags the card by its number and lets go over the top of `to`, in small steps, like a hand. */
async function drag(page: Page, from: Locator, number: number, to: Locator): Promise<void> {
  const handle = from.getByText(`#${number}`, { exact: true });
  await handle.scrollIntoViewIfNeeded();
  const start = (await handle.boundingBox())!;
  const end = (await to.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 8, {
    steps: 4,
  });
  await page.mouse.move(end.x + end.width / 2, end.y + Math.min(12, end.height / 4), { steps: 20 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: done columns collapsed.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { openDoneStages: [] } });
  await context.close();
});

test('a delivered task shows no description pencil, only the hint with Reabrir', async ({
  page,
}) => {
  const number = await deliveredTask(page, 'Entregue sem lápis');

  await page.goto(`/tasks/${number}`);

  await expect(page.getByText('Tarefa finalizada. Reabra para editar.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reabrir', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0);
  // Titles can expand for reading; finished tasks still offer no title editor.
  await expect(page.getByRole('heading', { name: 'Entregue sem lápis' })).toBeVisible();
});

test('Reabrir with a reason moves the task back and the pencil returns', async ({ page }) => {
  const number = await deliveredTask(page, 'Reabrir pela tela');
  await page.goto(`/tasks/${number}`);

  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  const dialog = reopenDialog(page, number);
  await pickIn(dialog, 'Voltar para', 'Trabalhando');
  await dialog.getByLabel('Motivo (opcional)').fill('O botão quebrou no Safari');
  await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();
  await expect(page.getByText('Tarefa finalizada. Reabra para editar.')).toHaveCount(0);
  const reopened = await taskOf(page, number);
  expect(reopened.stageId).toBe(await stageId(page, 'Trabalhando'));
  expect(reopened.isLocked).toBe(false);
});

test('Registro shows who reopened the task and why', async ({ page }) => {
  const number = await deliveredTask(page, 'Reabrir e ver o Registro');
  await page.goto(`/tasks/${number}`);
  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  const dialog = reopenDialog(page, number);
  await dialog.getByLabel('Motivo (opcional)').fill('Mudança pedida pelo cliente');
  await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();

  await page.getByRole('tab', { name: /^Registro/ }).click();
  // The list (the view is remembered, and another spec may have left the tree on).
  await page
    .getByRole('group', { name: 'Ver o registro como' })
    .getByRole('button', { name: 'Lista' })
    .click();

  await expect(page.getByText(/reabriu a tarefa \(Mudança pedida pelo cliente\)/)).toBeVisible();
});

test('the stage stepper asks the reason before taking a task out of Entregue', async ({ page }) => {
  const number = await deliveredTask(page, 'Reabrir pelo seletor de etapa');
  await page.goto(`/tasks/${number}`);

  await page.getByRole('button', { name: 'Voltar para Pausada' }).click();
  const dialog = reopenDialog(page, number);
  await expect(dialog).toBeVisible();
  // Cancelar moves nothing.
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await taskOf(page, number)).isLocked).toBe(true);
});

test('a drag out of Entregue asks the reason, then moves the card', async ({ page }) => {
  const number = await deliveredTask(page, 'Reabrir arrastando');
  const done = (await stages(page)).filter((stage) => stage.timeBehaviour === 'done');
  await page.request.patch('/api/v1/me/preferences', {
    data: { openDoneStages: done.map((stage) => stage.id) },
  });
  await page.goto(`/boards/${seed.boardId}`);
  await findInColumn(page, 'Entregue', number);
  const entregue = page.getByRole('region', { name: 'Entregue', exact: true });
  const trabalhando = page.getByRole('region', { name: 'Trabalhando', exact: true });

  await drag(
    page,
    entregue.getByRole('article', { name: new RegExp(`^#${number} `) }),
    number,
    trabalhando,
  );

  const dialog = reopenDialog(page, number);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Ela sai de Entregue, volta para Trabalhando');
  // The reason is optional: one free-text note, no fixed choices.
  await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => (await taskOf(page, number)).stageId)
    .toBe(await stageId(page, 'Trabalhando'));
});
