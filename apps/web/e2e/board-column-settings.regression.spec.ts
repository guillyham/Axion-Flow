// Regression (user report 2026-11-29): columns made with "Nova coluna" were all "Não conta tempo"
// and nothing could change that, so a board's Entregue never delivered and its chain rules never
// offered "Criar a próxima tarefa…". Now Nova coluna asks for the column's type, the column's ⋯
// has "Editar coluna" (a modal: name and type; only the name on the Backlog), and Automações warns
// when a board with rules has no column to deliver to (spec §19, changed 2026-11-29).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Stage = { id: string; name: string; timeBehaviour: string; isAborted: boolean };
type Board = { id: string; name: string; stages: Stage[] };

async function newBoardWithRule(page: Page, name: string): Promise<Board> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name });
  const [web, review] = await Promise.all([
    typeId(page, 'Implementação Web'),
    typeId(page, 'Revisar o código'),
  ]);
  const put = await page.request.put(`/api/v1/boards/${board.id}/chain-rules`, {
    data: { rules: [{ triggerTypeId: web, followups: [{ typeId: review }] }] },
  });
  expect(put.ok()).toBe(true);
  return board;
}

async function stagesOf(page: Page, boardId: string): Promise<Stage[]> {
  return (await getJson<Board>(page, `/api/v1/boards/${boardId}`)).stages;
}

/** A task of the rule's type, given the rule's chain, in the board's Backlog. */
async function newChainedTask(page: Page, boardId: string, title: string): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId,
    title,
    typeId: await typeId(page, 'Implementação Web'),
    applyChainRule: true,
  });
  return task.number;
}

/** Moves the task from its screen's stage stepper and expects the delivery prompt. */
async function deliverAndExpectPrompt(page: Page, number: number, stage: string): Promise<void> {
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('button', { name: /^Etapa atual: Backlog\./ }).click();
  await screen.getByRole('menuitemradio', { name: new RegExp(stage) }).click();
  const prompt = page.getByRole('alertdialog', { name: /^Criar a próxima tarefa: / });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Agora não' }).click();
  await expect(prompt).toHaveCount(0);
}

async function openColumnMenu(page: Page, stage: string): Promise<Locator> {
  await page.getByRole('button', { name: `Opções da coluna ${stage}` }).click();
  return page.getByRole('menu', { name: `Opções da coluna ${stage}` });
}

async function openEditColumn(page: Page, stage: string): Promise<Locator> {
  const menu = await openColumnMenu(page, stage);
  await menu.getByRole('menuitem', { name: 'Editar coluna' }).click();
  const dialog = page.getByRole('dialog', { name: `Editar coluna ${stage}` });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** What "Tipo da coluna" says for each kind of column (columnKind in pt-BR.json). */
const KIND_TEXT = {
  counting: 'Trabalhando: conta tempo',
  not_counting: 'Não conta tempo',
  done: 'Entregue: a tarefa é entregue aqui',
  aborted: 'Abortada: entregue sem as tarefas seguintes',
} as const;

async function addColumn(page: Page, name: string, kind: keyof typeof KIND_TEXT): Promise<void> {
  await page.getByRole('button', { name: 'Nova coluna' }).click();
  await page.getByRole('textbox', { name: 'Nome da nova coluna' }).fill(name);
  await pickIn(page.locator('body'), 'Tipo da nova coluna', KIND_TEXT[kind]);
  await page.getByRole('button', { name: 'Criar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Nova coluna' })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', boardId: seed.boardId, taskTabs: [], openDoneStages: [] },
  });
  await page.close();
});

test('Nova coluna makes counting, done and aborted columns; done delivers and offers the next task', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await newBoardWithRule(page, 'Colunas novas');
  await page.goto(`/boards/${board.id}`);

  await page.getByRole('button', { name: 'Nova coluna' }).click();
  // Counting is the default.
  await expect(pickerField(page.locator('body'), 'Tipo da nova coluna')).toHaveText(
    KIND_TEXT.counting,
  );
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await addColumn(page, 'Entregue', 'done');
  await addColumn(page, 'Abortada', 'aborted');
  await addColumn(page, 'Trabalhando', 'counting');

  const stages = (await stagesOf(page, board.id)).map((stage) => [
    stage.name,
    stage.timeBehaviour,
    stage.isAborted,
  ]);
  expect(stages).toEqual([
    ['Backlog', 'not_counting', false],
    ['Trabalhando', 'counting', false],
    ['Entregue', 'done', false],
    ['Abortada', 'done', true],
  ]);

  const number = await newChainedTask(page, board.id, 'Página de preços');
  await deliverAndExpectPrompt(page, number, 'Entregue');
});

test('Editar coluna renames a column and turns it done, so it delivers; Automações warns until then', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  // The user's board: every column made "Não conta tempo".
  const board = await newBoardWithRule(page, 'Colunas antigas');
  for (const name of ['Trabalhando', 'Entregue']) {
    await postJson(page, `/api/v1/boards/${board.id}/stages`, { name });
  }

  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const automations = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(
    automations.getByText(
      'Este quadro não tem etapa de entrega: as tarefas seguintes só são oferecidas ao entregar.',
    ),
  ).toBeVisible();
  await expect(automations.getByText(/Editar coluna/)).toBeVisible();
  await automations.getByRole('button', { name: 'Fechar' }).click();

  // Rename.
  let dialog = await openEditColumn(page, 'Trabalhando');
  await dialog.getByRole('textbox', { name: 'Nome da coluna' }).fill('Fazendo');
  await pickIn(dialog, 'Tipo da coluna', KIND_TEXT.counting);
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Fazendo', exact: true })).toBeVisible();

  // Turn Entregue into a delivery column.
  dialog = await openEditColumn(page, 'Entregue');
  const kind = pickerField(dialog, 'Tipo da coluna');
  // Saved as "Não conta tempo": the dialog opens on that, and the person picks the delivery type.
  await expect(kind).toHaveText(KIND_TEXT.not_counting);
  await pickIn(dialog, 'Tipo da coluna', KIND_TEXT.done);
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);

  const stages = (await stagesOf(page, board.id)).map((stage) => [stage.name, stage.timeBehaviour]);
  expect(stages).toEqual([
    ['Backlog', 'not_counting'],
    ['Fazendo', 'counting'],
    ['Entregue', 'done'],
  ]);

  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  await expect(
    automations.getByRole('heading', { name: 'Tarefas seguintes por tipo' }),
  ).toBeVisible();
  await expect(automations.getByText(/não tem etapa de entrega/)).toHaveCount(0);
  await automations.getByRole('button', { name: 'Fechar' }).click();

  const number = await newChainedTask(page, board.id, 'Carrinho salvo');
  await deliverAndExpectPrompt(page, number, 'Entregue');
});

test('the board’s last done column keeps a done type in Editar coluna', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Uma entrega' });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  await page.goto(`/boards/${board.id}`);
  // A done column starts collapsed; open it to reach its ⋯.
  await page.getByRole('button', { name: /^Entregue, 0 tarefas, coluna recolhida/ }).click();

  const dialog = await openEditColumn(page, 'Entregue');
  await expect(
    dialog.getByText('É a única coluna de entrega do quadro: continua sendo de entrega.'),
  ).toBeVisible();
  // Only the done kinds are offered.
  await pickerField(dialog, 'Tipo da coluna').click();
  const kinds = dialog.getByRole('listbox', { name: 'Tipo da coluna', exact: true });
  await expect(kinds.getByRole('option')).toHaveText([KIND_TEXT.done, KIND_TEXT.aborted]);
});

// Regression (owner, 2026-12-03: "back log has to be editable (name) and deleteable"): the
// Backlog's Editar coluna used to be disabled. Renaming it is backlog-column.regression.spec.ts.
test('the Backlog offers Editar coluna, with its type shown but fixed', async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Só Backlog' });
  await page.goto(`/boards/${board.id}`);

  const dialog = await openEditColumn(page, 'Backlog');
  const kind = pickerField(dialog, 'Tipo da coluna');
  await expect(kind).toBeDisabled();
  await expect(kind).toHaveText(KIND_TEXT.not_counting);
  await expect(dialog.getByText(/primeira coluna do quadro \(o Backlog\)/)).toBeVisible();
});

// Regression (coordinator review, 2026-11-30): opening Editar coluna on a column whose name matches
// another type ("Abortada" saved as counting) showed and would save the named type, so a rename or
// a plain Salvar could change what the column does. The saved type shows until the name is edited.
test('Editar coluna opens on the saved type, even when the name matches another', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Nome enganoso' });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Abortada',
    timeBehaviour: 'counting',
  });
  await page.goto(`/boards/${board.id}`);

  const dialog = await openEditColumn(page, 'Abortada');

  await expect(pickerField(dialog, 'Tipo da coluna')).toHaveText(KIND_TEXT.counting);
});
