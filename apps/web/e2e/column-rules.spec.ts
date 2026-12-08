// Regras de colunas (user request 2026-11-29): a board admin says, in Automações › Regras de
// colunas, that a task needs an .sql attachment to enter Entregue. A member's drag there is
// refused with "Para entrar em Entregue, anexe um arquivo .sql." and the card stays; attaching an
// .sql from that dialog lets it through. An admin (whose profile may move without the
// requirements) is asked "Entregar mesmo assim?", and Registro shows the bypass. "Novo quadro"
// copies the columns and rules of the board picked in "Copiar automações de".
//
// The spec works on boards of its own, so the shared seeded board keeps no rule.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/modals/${name}.png`, import.meta.url));

const boardName = 'Regras de colunas e2e';
type Stage = { id: string; name: string };
type Board = { id: string; stages: Stage[] };
type Task = { number: number; stageId: string };

let board: Board;

const stageIdOf = (name: string) => board.stages.find((stage) => stage.name === name)!.id;

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

/** Entregue is a done column, folded by default: open it so a card can be dropped on it. */
async function showEntregue(page: Page): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', {
    data: { openDoneStages: [stageIdOf('Entregue')] },
  });
}

async function openAutomations(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog).toBeVisible();
  return dialog;
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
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

async function newTask(page: Page, title: string): Promise<number> {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title,
  });
  return number;
}

async function stageOfTask(page: Page, number: number): Promise<string> {
  return (await getJson<Task>(page, `/api/v1/tasks/${number}`)).stageId;
}

/** The .sql rule of the first test, set through the API when a test runs on its own. */
async function ensureSqlRule(page: Page): Promise<void> {
  const path = `/api/v1/boards/${board.id}/column-rules`;
  const { items } = await getJson<{ items: unknown[] }>(page, path);
  if (items.length > 0) return;
  await postJson(page, path, {
    stageId: stageIdOf('Entregue'),
    requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
    taskTypeIds: null,
  });
}

test.beforeAll(async ({ browser }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: boardName,
    memberIds: [marcio.id],
  });
  await postJson(page, `/api/v1/boards/${created.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
    isAborted: false,
  });
  await postJson(page, `/api/v1/boards/${created.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
    isAborted: false,
  });
  board = await getJson<Board>(page, `/api/v1/boards/${created.id}`);
  await page.close();
});

test.afterAll(async ({ browser }) => {
  for (const user of [seed.userA, seed.userB]) {
    const page = await browser.newPage();
    await logIn(page, user);
    await page.request.patch('/api/v1/me/preferences', {
      data: { theme: 'dark', boardId: seed.boardId, taskTabs: [], openDoneStages: [] },
    });
    await page.close();
  }
});

test('a board admin adds a column rule in the Regras de colunas tab', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${board.id}`);
  const dialog = await openAutomations(page);

  // Two tabs; Tarefas seguintes first, as before.
  const chainTab = dialog.getByRole('tab', { name: 'Tarefas seguintes' });
  await expect(chainTab).toHaveAttribute('aria-selected', 'true');
  await chainTab.press('ArrowRight');
  const columnsTab = dialog.getByRole('tab', { name: 'Regras de colunas' });
  await expect(columnsTab).toHaveAttribute('aria-selected', 'true');
  const panel = dialog.getByRole('tabpanel', { name: 'Regras de colunas' });
  await expect(panel).toContainText('Nenhuma regra ainda');

  // The explanation sits behind the "?".
  await panel.getByRole('button', { name: 'Ajuda: Regras de colunas' }).click();
  await expect(panel.getByRole('note')).toContainText('anexo .sql para entrar em Entregue');
  await panel.getByRole('button', { name: 'Ajuda: Regras de colunas' }).click();

  // Laid out like Eu › Automações (owner request 2026-12-03): "+ Nova" opens a new rule in the
  // editor beside the list, in steps: Quando (the column), Se (the types), Então (the requirement).
  await panel.getByRole('button', { name: 'Nova regra de coluna' }).click();
  const form = panel.getByRole('form', { name: 'Nova regra de coluna' });
  await pickIn(form, 'Coluna', 'Entregue');
  await expect(pickerField(form, 'Exigir')).toHaveText('Anexo com extensão');
  await form.getByLabel('Extensões').fill('sql, s-q');
  await expect(form).toContainText('Não são extensões: s-q');
  await expect(form.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await form.getByLabel('Extensões').fill('sql');
  await expect(form.getByLabel('Em resumo')).toContainText(
    'Quando uma tarefa for entrar em Entregue, então ela precisa ter anexo .sql.',
  );
  await form.getByRole('button', { name: 'Salvar' }).click();

  const rules = panel.getByRole('list', { name: 'Regras de colunas' });
  await expect(rules.getByRole('article')).toHaveCount(1);
  await expect(rules.getByRole('article', { name: 'Para entrar em Entregue' })).toContainText(
    'exige anexo .sql · todos os tipos',
  );
  const saved = panel.getByRole('form', { name: 'Editar a regra de Entregue' });
  await expect(saved.getByRole('status')).toHaveText('Regra salva');
  await expect(saved.getByRole('button', { name: 'Apagar' })).toBeVisible();

  await expectAaContrast(page, 'Regras de colunas (dark)');
  await page.screenshot({ path: screenshot('column-rules-dark') });
  await setTheme(page, 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const again = await openAutomations(page);
  await again.getByRole('tab', { name: 'Regras de colunas' }).click();
  await expect(again.getByRole('article', { name: 'Para entrar em Entregue' })).toBeVisible();
  await expectAaContrast(page, 'Regras de colunas (light)');
  await page.screenshot({ path: screenshot('column-rules-light') });
  await setTheme(page, 'dark');
});

test('a member’s drag into Entregue is refused until an .sql is attached', async ({ page }) => {
  await logIn(page, seed.userA);
  await ensureSqlRule(page);
  await logIn(page, seed.userB);
  await showEntregue(page);
  const number = await newTask(page, 'Script do banco');
  await page.goto(`/boards/${board.id}`);

  await drag(page, column(page, 'Backlog'), number, column(page, 'Entregue'));

  const prompt = page.getByRole('alertdialog', { name: 'Requisito da coluna Entregue' });
  await expect(prompt).toContainText('Para entrar em Entregue, anexe um arquivo .sql.');
  // A member may not move without the requirements: no "Entregar mesmo assim".
  await expect(prompt.getByRole('button', { name: 'Entregar mesmo assim' })).toHaveCount(0);
  await expect(column(page, 'Backlog').getByText(`#${number}`, { exact: true })).toBeVisible();
  // Once the drop has settled, the card is only in Backlog: no copy left over Entregue.
  await expect(page.getByRole('article', { name: new RegExp(`^#${number} `) })).toHaveCount(1);
  expect(await stageOfTask(page, number)).toBe(stageIdOf('Backlog'));
  await expectAaContrast(page, 'the refusal (dark)');
  await page.screenshot({ path: screenshot('column-rule-refused') });

  await prompt.getByLabel(`Anexar um arquivo à tarefa ${number}`).setInputFiles({
    name: 'migracao.SQL',
    mimeType: 'application/sql',
    buffer: Buffer.from('select 1;'),
  });

  await expect(prompt).toHaveCount(0);
  await expect(column(page, 'Entregue').getByText(`#${number}`, { exact: true })).toBeVisible();
  expect(await stageOfTask(page, number)).toBe(stageIdOf('Entregue'));
});

test('an admin may deliver anyway, and Registro shows the bypass', async ({ page }) => {
  await logIn(page, seed.userA);
  await ensureSqlRule(page);
  await showEntregue(page);
  const number = await newTask(page, 'Sem o script');
  await page.goto(`/boards/${board.id}`);

  await drag(page, column(page, 'Backlog'), number, column(page, 'Entregue'));

  const prompt = page.getByRole('alertdialog', { name: 'Requisito da coluna Entregue' });
  await expect(prompt).toContainText('Esta tarefa não tem o anexo .sql exigido.');
  await expect(prompt).toContainText('Entregar mesmo assim?');
  await page.screenshot({ path: screenshot('column-rule-override') });
  await prompt.getByRole('button', { name: 'Entregar mesmo assim' }).click();

  await expect(prompt).toHaveCount(0);
  await expect.poll(() => stageOfTask(page, number)).toBe(stageIdOf('Entregue'));

  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('tab', { name: 'Registro' }).click();
  const registro = screen.getByRole('tabpanel', { name: 'Registro' });
  await registro.getByRole('button', { name: 'Lista' }).click();
  await expect(registro).toContainText('moveu para Entregue sem o anexo exigido (.sql)');
  await page.screenshot({ path: screenshot('column-rule-bypass-registro') });
});

test('Novo quadro copies the columns and rules of the board picked', async ({ page }) => {
  await logIn(page, seed.userA);
  await ensureSqlRule(page);
  await page.goto('/boards');

  await page.getByRole('button', { name: 'Novo quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo quadro' });
  await dialog.getByRole('textbox', { name: 'Nome' }).fill('Regras copiadas e2e');
  const copyFrom = pickerField(dialog, 'Copiar automações de');
  // Some board is picked by default (the newest sprint); "Não copiar" is there too.
  await expect(copyFrom).not.toHaveText('Não copiar');
  await pickIn(dialog, 'Copiar automações de', boardName);
  await page.screenshot({ path: screenshot('new-board-copy-from') });
  const answer = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/v1/boards'),
  );
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await dialog.getByRole('button', { name: 'Criar quadro' }).click();
  const copy = (await (await answer).json()) as { id: string };
  await expect(dialog).toBeHidden();

  const copied = await getJson<Board>(page, `/api/v1/boards/${copy.id}`);
  expect(copied.stages.map((stage) => stage.name)).toEqual(['Backlog', 'Trabalhando', 'Entregue']);
  const rules = await getJson<{ items: { stageName: string; stageId: string }[] }>(
    page,
    `/api/v1/boards/${copy.id}/column-rules`,
  );
  expect(rules.items).toEqual([
    expect.objectContaining({
      stageName: 'Entregue',
      stageId: copied.stages.find((stage) => stage.name === 'Entregue')!.id,
    }),
  ]);
});
