// The new-task form's header line (owner report, 2026-12-11): Quadro / Etapa, Tipo and Projeto used
// to wrap wherever their names ended, as stacked pills of different shapes with "no projeto" left
// hanging. However long the names are, the four fields are the same size, stay in their rows and
// columns, and leave no part of the header over another or outside the window: under the heading, all
// four in one row (the arrangement the owner chose, 2026-12-11), and two by two on a phone (390).
// Each has its title right above it.
// Checked for Nova tarefa and for "Criar a partir desta", whose title also opens with the cursor at
// its start. The spec makes its own board, type and projects, and puts them away after it.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { pickIn, pickerField } from './support/pickers.js';
import { logIn, postJson, postTask, seed } from './support/session.js';

const LONG_BOARD = 'Sprint 971 da equipe de implantação e acompanhamento de integrações';
const LONG_STAGE = 'Aguardando a homologação e o retorno de quem pediu';
const LONG_TYPE = 'Acompanhamento da homologação com a equipe de atendimento';
const LONG_PROJECT = 'Portal de assinaturas com relatórios e cobrança recorrente';
const LONG_TITLE =
  'Implementar melhoria na geração de documentos e faturas de serviço com desconto por ' +
  'pontualidade, com o resumo mensal enviado a cada responsável';
/** Names as long as most are: at the form's full width they are read whole. */
const EVERYDAY = { board: 'Sprint 972', type: 'Implementação Nova', project: 'Versão Adaptada' };

const FIELDS = ['Quadro', 'Etapa', 'Tipo', 'Projeto'];
const WINDOWS = [
  { width: 1500, height: 900, rows: 1 },
  { width: 1000, height: 800, rows: 1 },
  { width: 390, height: 844, rows: 2 },
];

type Id = { id: string };
type Box = { x: number; y: number; width: number; height: number };

let longBoard: Id & { stages: (Id & { name: string })[] };
let everydayBoard: Id;
let types: { long: Id; everyday: Id };
let projects: { long: Id; everyday: Id };
let longTask: { number: number };
let everydayTask: { number: number };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/new-task-header/${name}.png`, import.meta.url));

async function patch(page: Page, path: string, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch(`/api/v1/${path}`, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const newType = (name: string) => postJson<Id>(page, '/api/v1/task-types', { name });
  const client = await postJson<Id>(page, '/api/v1/clients', { name: 'Cliente do cabeçalho' });
  const newProject = (name: string) =>
    postJson<Id>(page, '/api/v1/projects', { name, clientId: client.id });
  const newBoard = (name: string) => postJson<typeof longBoard>(page, '/api/v1/boards', { name });
  types = { long: await newType(LONG_TYPE), everyday: await newType(EVERYDAY.type) };
  projects = { long: await newProject(LONG_PROJECT), everyday: await newProject(EVERYDAY.project) };
  longBoard = await newBoard(LONG_BOARD);
  everydayBoard = await newBoard(EVERYDAY.board);
  await postJson(page, `/api/v1/boards/${longBoard.id}/stages`, {
    name: LONG_STAGE,
    timeBehaviour: 'counting',
  });
  longTask = await postTask(page, {
    boardId: longBoard.id,
    title: LONG_TITLE,
    typeId: types.long.id,
    projectId: projects.long.id,
  });
  everydayTask = await postTask(page, {
    boardId: everydayBoard.id,
    title: 'Corrigir o total da fatura',
    typeId: types.everyday.id,
    projectId: projects.everyday.id,
  });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  for (const type of Object.values(types)) {
    await patch(page, `task-types/${type.id}`, { isHidden: true });
  }
  for (const project of Object.values(projects)) {
    await patch(page, `projects/${project.id}`, { isClosed: true });
  }
  await patch(page, 'me/preferences', { theme: 'dark', boardId: seed.boardId });
  await page.close();
});

/** Nova tarefa, from the top bar of the board. */
async function openNew(page: Page, boardId: string): Promise<Locator> {
  await page.goto(`/boards/${boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

/** "Criar a partir desta", from the ⋯ menu of the task's own screen. */
async function openClone(page: Page, number: number): Promise<Locator> {
  await page.goto(`/tasks/${number}`);
  await page.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await page.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
  const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${number}` });
  await expect(form).toBeVisible();
  return form;
}

async function fillWithLongNames(form: Locator): Promise<void> {
  await pickIn(form, 'Etapa', LONG_STAGE);
  await pickIn(form, 'Tipo', LONG_TYPE);
  await pickIn(form, 'Projeto', LONG_PROJECT);
}

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The header in order: the four fields alike, in `rows` rows, nothing over or outside another. */
async function expectTidyHeader(form: Locator, rows: number): Promise<void> {
  const header = form.locator('.new-task__head');
  const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
  const head = await box(header);
  const fields = await Promise.all(FIELDS.map((field) => box(pickerField(form, field))));
  const close = await box(header.getByRole('button', { name: 'Fechar' }));
  const [board, stage, type, project] = fields as [Box, Box, Box, Box];
  const titles = await Promise.all(
    FIELDS.map((field) => box(header.getByText(field, { exact: true }))),
  );

  // The same size, and as many rows as this window has.
  expect(new Set(fields.map((field) => field.height)).size, 'field heights').toBe(1);
  expect(new Set(fields.map((field) => Math.round(field.width))).size, 'field widths').toBe(1);
  expect(new Set(fields.map((field) => Math.round(field.y))).size, 'rows of fields').toBe(rows);
  expect(stage.y, 'Quadro and Etapa on one row').toBeCloseTo(board.y, 0);
  expect(project.y, 'Tipo and Projeto on one row').toBeCloseTo(type.y, 0);
  if (rows === 1) {
    const gaps = fields.slice(1).map((field, index) => {
      const before = fields[index]!;
      return Math.round(field.x - (before.x + before.width));
    });
    expect(new Set(gaps).size, `the gaps between the fields: ${gaps.join(', ')}`).toBe(1);
  } else {
    expect([type.x, type.width], 'Tipo under Quadro').toEqual([board.x, board.width]);
    expect([project.x, project.width], 'Projeto under Etapa').toEqual([stage.x, stage.width]);
  }

  // Nothing over another, nothing outside the header, nothing wider than the form.
  const heading = await box(header.getByRole('heading', { level: 2 }));
  expect(board.x, 'the fields start where the heading does').toBeCloseTo(heading.x, 0);
  for (const [index, title] of titles.entries()) {
    const field = fields[index]!;
    expect(title.y, 'the titles go under the heading').toBeGreaterThanOrEqual(
      heading.y + heading.height,
    );
    expect(title.x, `the title of ${FIELDS[index]} starts where the field does`).toBe(field.x);
    const gap = field.y - (title.y + title.height);
    expect(gap, `the title of ${FIELDS[index]} right above it`).toBeGreaterThanOrEqual(0);
    expect(gap, `the title of ${FIELDS[index]} right above it`).toBeLessThanOrEqual(8);
  }
  const parts = [heading, ...titles, ...fields, close];
  for (const [index, part] of parts.entries()) {
    for (const other of parts.slice(index + 1)) {
      expect(overlap(part, other), `${JSON.stringify(part)} over ${JSON.stringify(other)}`).toBe(
        false,
      );
    }
    expect(part.x).toBeGreaterThanOrEqual(head.x);
    expect(part.x + part.width).toBeLessThanOrEqual(head.x + head.width);
    expect(part.y + part.height).toBeLessThanOrEqual(head.y + head.height);
  }
  const isCut = (locator: Locator) =>
    locator.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(await isCut(form), 'the form scrolls sideways').toBe(false);
  expect(await isCut(header), 'the header overflows').toBe(false);
  expect(await isCut(header.getByRole('heading', { level: 2 })), 'the heading is cut').toBe(false);
  // × stays at the top right, level with the heading.
  expect(close.x + close.width).toBeGreaterThan(head.x + head.width - 20);
  const centre = (part: Box) => part.y + part.height / 2;
  expect(Math.abs(centre(close) - centre(heading)), '× level with the heading').toBeLessThan(1);
}

/** Every field's list opens under it and inside the window. */
async function expectListsBelow(page: Page, form: Locator): Promise<void> {
  for (const field of FIELDS) {
    await pickerField(form, field).click();
    const list = form.locator('.search-picker__popover');
    await expect(list).toBeVisible();
    const fieldBox = (await pickerField(form, field).boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(listBox.y, `${field} opens below`).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
    expect(listBox.x).toBeGreaterThanOrEqual(0);
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`long names keep the header in order at every width (${theme})`, async ({ page }) => {
    test.setTimeout(180_000);
    await logIn(page, seed.userA);
    await patch(page, 'me/preferences', { theme });
    for (const { width, height, rows } of WINDOWS) {
      await page.setViewportSize({ width, height });

      await test.step(`Nova tarefa at ${width} px`, async () => {
        const form = await openNew(page, longBoard.id);
        await page.screenshot({ path: screenshot(`new-empty-${width}-${theme}`) });
        await fillWithLongNames(form);
        await page.screenshot({ path: screenshot(`new-long-${width}-${theme}`) });
        await expectTidyHeader(form, rows);
        await expect(pickerField(form, 'Projeto').getByText(LONG_PROJECT)).toHaveAttribute(
          'title',
          LONG_PROJECT,
        );
      });

      await test.step(`Criar a partir desta at ${width} px`, async () => {
        const form = await openClone(page, longTask.number);
        await expect(pickerField(form, 'Projeto')).toHaveText(LONG_PROJECT);
        await page.screenshot({ path: screenshot(`clone-long-${width}-${theme}`) });
        await expectTidyHeader(form, rows);
        await expect(form.getByRole('heading', { level: 2 })).toHaveText(
          `Nova tarefa a partir da #${longTask.number}`,
        );
        await expectListsBelow(page, form);
        await expect.poll(() => lowContrast(page), { message: `${width} ${theme}` }).toEqual([]);
      });
    }
  });
}

test('everyday names are read whole at the full width of the form, for a clone too', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await patch(page, 'me/preferences', { theme: 'dark' });
  for (const width of [1500, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    const form = await openClone(page, everydayTask.number);
    await expect(pickerField(form, 'Projeto')).toHaveText(EVERYDAY.project);
    await page.screenshot({ path: screenshot(`clone-everyday-${width}-dark`) });
    await expectTidyHeader(form, 1);
    for (const field of FIELDS) {
      const name = pickerField(form, field).locator('.search-picker__value');
      expect(await name.evaluate((text) => text.scrollWidth <= text.clientWidth), field).toBe(true);
    }
  }
});

test('a clone opens with the cursor at the start of its long title (regression)', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openClone(page, longTask.number);
  const title = form.getByRole('textbox', { name: 'Título da tarefa' });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue(LONG_TITLE);
  expect(
    await title.evaluate((input: HTMLInputElement) => ({
      start: input.selectionStart,
      end: input.selectionEnd,
      scrolled: input.scrollLeft,
    })),
  ).toEqual({ start: 0, end: 0, scrolled: 0 });

  await page.keyboard.type('Revisão: ');
  await expect(title).toHaveValue(`Revisão: ${LONG_TITLE}`);
});
