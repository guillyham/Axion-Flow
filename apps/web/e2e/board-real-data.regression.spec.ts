// Regressions from the front-end walk of 2026-11-29: board features that read placeholder data
// (pending/board.ts, pending/top-bar.ts) after the API had the real data, and the filter lists.
// - Quadros lists the newest sprint first, like the board switcher;
// - a card in a column shows its tags;
// - the ⚠ on the tab strip counts the urgent and the late open tasks, and looks calm at 0;
// - an open done column says when each task was delivered ("entregue 29/11");
// - Tags and Cliente in the filter sidebar offer their values and narrow the board;
// - the long filter lists have a quick search, and stay under their field when a chip is added;
// - "Personalizar cards" is kept per board and survives a reload;
// - Clonar's Quadro lists the newest sprint first, without the locked boards, and searches.
// On boards of their own, so the tasks other specs make do not get in the way.
import { expect, test, type Page } from '@playwright/test';
import { pickerField } from './support/pickers.js';
import { logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Board = { id: string; name: string; stages: { id: string; name: string }[] };

// Names are unique per run: Playwright runs beforeAll again in a new worker after a failure, and
// tag and client names are unique per company.
const RUN = Date.now().toString(36);
const MAIN_BOARD = `Quadro dos dados reais ${RUN}`;
const OTHER_BOARD = `Outro quadro dos dados reais ${RUN}`;
const TITLES = {
  urgentTagged: 'Urgente com etiqueta',
  late: 'Atrasada do cliente',
  plain: 'Tarefa comum',
  delivered: 'Entregue hoje',
};
const TAG = `etiqueta_${RUN}`;
const CLIENT = `Cliente dos dados reais ${RUN}`;
const PROJECT = `Projeto dos dados reais ${RUN}`;

let main: Board;
let other: Board;
let deliveredNumber: number;
let urgentNumber: number;

async function putJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.put(path, { data });
  expect(res.ok(), `PUT ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

async function patchJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.patch(path, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

/** A board with Trabalhando and Entregue after its Backlog. */
async function newBoard(page: Page, name: string): Promise<Board> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const res = await page.request.get(`/api/v1/boards/${board.id}`);
  return (await res.json()) as Board;
}

const stageId = (board: Board, name: string) =>
  board.stages.find((stage) => stage.name === name)!.id;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  main = await newBoard(page, MAIN_BOARD);
  other = await newBoard(page, OTHER_BOARD);
  const working = stageId(main, 'Trabalhando');

  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: PROJECT,
  });
  const tag = await postJson<{ id: string }>(page, '/api/v1/tags', { name: TAG });
  const task = async (boardId: string, title: string, body: object = {}) =>
    (await postTask<{ number: number }>(page, { boardId, title, ...body })).number;

  urgentNumber = await task(main.id, TITLES.urgentTagged, {
    stageId: working,
    isUrgent: true,
    typeId: await typeId(page, 'Teste'),
  });
  await putJson(page, `/api/v1/tasks/${urgentNumber}/tags`, { tagIds: [tag.id] });
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  await task(main.id, TITLES.late, {
    stageId: working,
    projectId: project.id,
    desiredDueAt: threeDaysAgo,
    typeId: await typeId(page, 'Desenvolvimento'),
  });
  await task(main.id, TITLES.plain, { stageId: working });
  // Delivered, urgent and late: a delivered task needs no attention.
  deliveredNumber = await task(main.id, TITLES.delivered, {
    isUrgent: true,
    desiredDueAt: threeDaysAgo,
  });
  await postJson(page, `/api/v1/tasks/${deliveredNumber}/move`, {
    stageId: stageId(main, 'Entregue'),
  });
  await task(other.id, 'Tarefa do outro quadro', {
    stageId: stageId(other, 'Trabalhando'),
    projectId: project.id,
  });
  await page.close();
});

// Visiting a board makes it the person's board tab; give the other specs back the seeded one.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await patchJson(page, '/api/v1/me/preferences', {
    boardId: seed.boardId,
    openDoneStages: [],
    hiddenCardFieldsByBoard: {},
    theme: 'light',
  });
  await page.close();
});

async function openBoard(page: Page, board: Board): Promise<void> {
  await logIn(page, seed.userA);
  await patchJson(page, '/api/v1/me/preferences', { onlyMyTasks: false });
  await page.evaluate((id) => window.localStorage.removeItem(`rr:board-filters:${id}`), board.id);
  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

const column = (page: Page, name: string) => page.getByRole('region', { name });
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });
const cardTitled = (page: Page, title: string) =>
  page.getByRole('article', { name: new RegExp(` ${title}$`) });

/** The titles of the tasks the board shows, in any column. */
async function shownTitles(page: Page): Promise<string[]> {
  const labels = await page
    .getByRole('main', { name: MAIN_BOARD })
    .getByRole('article')
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') ?? ''));
  return labels.map((label) => label.replace(/^#\d+ /, '')).sort();
}

/** The sidebar's button of a field ("Tipo: Qualquer tipo"), its section opened first. */
async function fieldButton(page: Page, section: string, field: string) {
  const toggle = sidebar(page).getByRole('button', { name: new RegExp(`^${section}`, 'i') });
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  return sidebar(page).getByRole('button', { name: new RegExp(`^${field}: `) });
}

test('Quadros lists the newest sprint first, like the board switcher', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const number of [7, 10, 9]) {
    await postJson(page, '/api/v1/boards', { name: `Ordem ${RUN} ${number}` });
  }
  await page.goto('/boards');
  await expect(page.getByRole('link', { name: `Ordem ${RUN} 7` })).toBeVisible();
  const names = await page
    .getByRole('list', { name: 'Quadros' })
    .getByRole('listitem')
    .allTextContents();
  const ordem = names.filter((name) => name.startsWith(`Ordem ${RUN}`));
  expect(ordem).toEqual([`Ordem ${RUN} 10`, `Ordem ${RUN} 9`, `Ordem ${RUN} 7`]);
});

test('a card in a column shows its tags', async ({ page }) => {
  await openBoard(page, main);
  const card = column(page, 'Trabalhando').getByRole('article', {
    name: `#${urgentNumber} ${TITLES.urgentTagged}`,
  });
  await expect(card.getByText(TAG, { exact: true })).toBeVisible();
});

for (const layout of ['column-light', 'column-dark', 'backlog'] as const) {
  test(`card pills collapse and expand without opening or dragging the task (${layout})`, async ({
    page,
  }) => {
    await openBoard(page, main);
    await patchJson(page, '/api/v1/me/preferences', {
      theme: layout === 'column-dark' ? 'dark' : 'light',
    });
    const tags = await Promise.all(
      [null, '#17b890', '#5468ff'].map((color, index) =>
        postJson<{ id: string }>(page, '/api/v1/tags', {
          name: `Pill ${layout} ${index} ${RUN}`,
          color,
        }),
      ),
    );
    const title = `Collapsible pills ${layout}`;
    const task = await postTask<{ number: number }>(page, {
      boardId: main.id,
      title,
      typeId: await typeId(page, 'Analisar requisitos'),
      stageId: stageId(main, layout === 'backlog' ? 'Backlog' : 'Trabalhando'),
    });
    await putJson(page, `/api/v1/tasks/${task.number}/tags`, { tagIds: tags.map((tag) => tag.id) });
    await page.reload();
    const card = cardTitled(page, title);
    const toggle = card.getByRole('button', { name: /^Recolher etiquetas/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByText(`Pill ${layout} 0 ${RUN}`, { exact: true })).toBeVisible();
    await card.locator('.tag-chip__name').first().click();
    const expand = card.getByRole('button', { name: /^Expandir etiquetas/ });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText(`Pill ${layout} 0 ${RUN}`, { exact: true })).toBeHidden();
    const indicators = expand.locator('.type-chip, .tag-chip');
    await expect(indicators).toHaveCount(4);
    const colors = await indicators.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return {
          height: element.getBoundingClientRect().height,
          width: element.getBoundingClientRect().width,
          color: style.borderTopColor,
        };
      }),
    );
    for (const indicator of colors) {
      expect(indicator.height).toBeLessThanOrEqual(5);
      expect(indicator.width).toBe(18);
    }
    expect(colors[2]!.color).not.toBe(colors[1]!.color);
    await expect(indicators.last()).toHaveAttribute('title', new RegExp(`Pill ${layout} 2`));
    await expect(page).toHaveURL(new RegExp(`/boards/${main.id}$`));
    await expect(page.locator('.is-dragging')).toHaveCount(0);
    // A plain click acts on the whole column (board/columnLabels.ts): the other card in
    // Trabalhando collapses with it; a click in Backlog leaves Trabalhando as it was.
    await expect(cardTitled(page, TITLES.urgentTagged).locator('.type-chip')).toHaveCSS(
      'height',
      layout === 'backlog' ? '20px' : '4px',
    );
    await card.screenshot({ path: `e2e/screenshots/card-pills-${layout}.png` });
    await expand.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByText(`Pill ${layout} 0 ${RUN}`, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/boards/${main.id}$`));
    await card.locator('.type-chip').click();
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await card.getByRole('link', { name: title }).click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  });
}

test('the ⚠ counts the urgent and the late open tasks, and is calm on a quiet board', async ({
  page,
}) => {
  await openBoard(page, main);
  const alerts = page.getByRole('button', { name: /^Alertas do quadro/ });
  await expect(alerts).toHaveAccessibleName(
    'Alertas do quadro: 1 urgentes, 1 atrasadas, 0 bloqueadas',
  );
  await expect(alerts).toHaveText('2');
  await expect(alerts).not.toHaveClass(/is-calm/);

  await page.goto(`/boards/${other.id}`);
  await expect(alerts).toHaveAccessibleName(
    'Alertas do quadro: 0 urgentes, 0 atrasadas, 0 bloqueadas',
  );
  await expect(alerts).toHaveText('0');
  await expect(alerts).toHaveClass(/is-calm/);
  const background = await alerts.evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(background).toBe('rgba(0, 0, 0, 0)');
});

test('an open done column says when each task was delivered', async ({ page }) => {
  await openBoard(page, main);
  await page.getByRole('button', { name: /^Entregue, .* coluna recolhida: abrir$/ }).click();
  const today = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' }).format(
    new Date(),
  );
  const delivered = column(page, 'Entregue').getByRole('article', {
    name: `#${deliveredNumber} ${TITLES.delivered}`,
  });
  await expect(delivered.getByText(`entregue ${today}`)).toBeVisible();
});

for (const { field, choice, shows } of [
  { field: 'Tags', choice: TAG, shows: [TITLES.urgentTagged] },
  { field: 'Cliente', choice: CLIENT, shows: [TITLES.late] },
]) {
  test(`the ${field} filter offers its values and narrows the board`, async ({ page }) => {
    await openBoard(page, main);
    await (await fieldButton(page, 'Organização', field)).click();
    await page.getByRole('menu', { name: field }).getByText(choice, { exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(sidebar(page).getByRole('list', { name: 'Filtros ativos' })).toContainText(
      `${field}: ${choice}`,
    );
    await expect.poll(() => shownTitles(page)).toEqual(shows);
  });
}

test('a long filter list has a quick search', async ({ page }) => {
  await openBoard(page, main);
  await (await fieldButton(page, 'Organização', 'Tipo')).click();
  const search = page.getByRole('textbox', { name: 'Procurar em Tipo' });
  await expect(search).toBeFocused();
  await search.fill('desenvolv');
  const list = page.getByRole('menu', { name: 'Tipo' });
  await expect(list.getByRole('menuitemcheckbox', { name: 'Desenvolvimento' })).toBeVisible();
  await expect(list.getByRole('menuitemcheckbox', { name: 'Teste' })).toHaveCount(0);
  // ↓ goes from the search box to the first match.
  await search.press('ArrowDown');
  await expect(list.getByRole('menuitemcheckbox', { name: 'Desenvolvimento' })).toBeFocused();
});

test('the list stays under its field when picking adds a chip above it', async ({ page }) => {
  await openBoard(page, main);
  const button = await fieldButton(page, 'Organização', 'Tipo');
  await button.click();
  await page.getByRole('menu', { name: 'Tipo' }).getByText('Teste', { exact: true }).click();
  await expect(sidebar(page).getByRole('list', { name: 'Filtros ativos' })).toBeVisible();

  const field = (await button.boundingBox())!;
  // The search box and the list, in one box fixed to the screen: under the field, or over it
  // when there is no room below; 4px from it either way, not where the field used to be.
  const popover = page.getByRole('menu', { name: 'Tipo' }).locator('..');
  const box = (await popover.boundingBox())!;
  const gapBelow = box.y - (field.y + field.height);
  const gapAbove = field.y - (box.y + box.height);
  const nearestGap = Math.abs(gapBelow - 4) < Math.abs(gapAbove - 4) ? gapBelow : gapAbove;
  expect(Math.abs(nearestGap - 4)).toBeLessThan(2);
});

test('Personalizar cards is kept per board and survives a reload', async ({ page }) => {
  await openBoard(page, main);
  const lateCard = cardTitled(page, TITLES.late);
  await expect(lateCard.getByText(PROJECT)).toBeVisible();

  await page.getByRole('button', { name: 'Personalizar cards' }).click();
  const panel = page.getByRole('dialog', { name: 'Personalizar cards' });
  await panel.getByRole('checkbox', { name: 'Projeto' }).uncheck();
  await panel.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(lateCard.getByText(PROJECT)).toHaveCount(0);

  await page.reload();
  await expect(lateCard).toBeVisible();
  await expect(lateCard.getByText(PROJECT)).toHaveCount(0);

  await page.goto(`/boards/${other.id}`);
  await expect(cardTitled(page, 'Tarefa do outro quadro').getByText(PROJECT)).toBeVisible();
});

test('Clonar offers the boards that take tasks, newest sprint first, with a search', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const clonagem = `Clonagem ${RUN}`;
  for (const number of [7, 9]) {
    await postJson(page, '/api/v1/boards', { name: `${clonagem} ${number}` });
  }
  const locked = await postJson<Board>(page, '/api/v1/boards', { name: `${clonagem} 8` });
  await patchJson(page, `/api/v1/boards/${locked.id}`, { isLocked: true });
  await openBoard(page, main);

  const card = cardTitled(page, TITLES.plain);
  const number = (await card.getAttribute('aria-label'))!.match(/^#(\d+)/)![1];
  await card.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await page.getByRole('menuitem', { name: 'Clonar' }).click();
  const dialog = page.getByRole('dialog', { name: `Clonar a tarefa #${number}` });
  await expect(pickerField(dialog, 'Quadro')).toHaveText(MAIN_BOARD);

  await pickerField(dialog, 'Quadro').click();
  const options = await dialog
    .getByRole('listbox', { name: 'Quadro' })
    .getByRole('option')
    .allTextContents();
  expect(options.filter((name) => name.startsWith(clonagem))).toEqual([
    `${clonagem} 9`,
    `${clonagem} 7`,
  ]);
  await dialog.getByRole('combobox', { name: /^Digite para procurar/ }).fill(`${clonagem} 7`);
  await expect(dialog.getByRole('listbox', { name: 'Quadro' }).getByRole('option')).toHaveText([
    `${clonagem} 7`,
  ]);
});
