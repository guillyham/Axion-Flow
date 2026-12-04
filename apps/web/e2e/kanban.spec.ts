// Kanban basics (plan: delivery 1, Task W6; spec §27): dragging cards within and across columns,
// the column header's + and ⋯, selecting cards by their hover checkbox, and the selection bar's
// bulk actions through `POST /tasks/bulk`. Delivering by dragging or in bulk asks before creating
// the next chained task, like every other delivery (§22).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import type { E2eSeed } from './support/api-server.js';
import { pickIn, pickerField } from './support/pickers.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

type Stage = { id: string; name: string };
type Person = { id: string; username: string; name: string };
type Task = { number: number; title: string; stageId: string; assignees: { id: string }[] };

async function logIn(page: Page, user: E2eSeed['userA']): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
}

async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.ok(), `GET ${path}`).toBe(true);
  return (await res.json()) as T;
}

async function stageId(page: Page, name: string): Promise<string> {
  const board = await getJson<{ stages: Stage[] }>(page, `/api/v1/boards/${seed.boardId}`);
  return board.stages.find((stage) => stage.name === name)!.id;
}

async function typeId(page: Page, name: string): Promise<string> {
  const { items } = await getJson<{ items: { id: string; name: string }[] }>(
    page,
    '/api/v1/task-types',
  );
  return items.find((type) => type.name === name)!.id;
}

async function marcio(page: Page): Promise<Person> {
  const { items } = await getJson<{ items: Person[] }>(page, '/api/v1/users?limit=100');
  return items.find((person) => person.username === seed.userB.username)!;
}

/** A task made through the API, in `stage` (the Backlog when left out). */
async function createTask(
  page: Page,
  title: string,
  extra: Record<string, unknown> = {},
): Promise<number> {
  const res = await page.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title, ...extra },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { number: number }).number;
}

async function task(page: Page, number: number): Promise<Task> {
  return getJson<Task>(page, `/api/v1/tasks/${number}`);
}

function column(page: Page, stage: string): Locator {
  return page.getByRole('region', { name: stage, exact: true });
}

/** Opens the board's done columns (they start collapsed, spec §27) for the signed-in person. */
async function openDoneColumns(page: Page): Promise<void> {
  const res = await page.request.get(`/api/v1/boards/${seed.boardId}`);
  const board = (await res.json()) as { stages: { id: string; timeBehaviour: string }[] };
  const done = board.stages.filter((stage) => stage.timeBehaviour === 'done');
  await page.request.patch('/api/v1/me/preferences', {
    data: { openDoneStages: done.map((stage) => stage.id) },
  });
}

/** A done column collapsed into its strip: a button named after the stage and its count. */
function collapsedColumn(page: Page, stage: string): Locator {
  return page.getByRole('button', {
    name: new RegExp(`^${stage}, [0-9]+ tarefas?, coluna recolhida: abrir$`),
  });
}

function card(page: Page, stage: string, number: number, title: string): Locator {
  return column(page, stage).getByRole('article', { name: `#${number} ${title}` });
}

/** The task numbers of a column, top to bottom, keeping only `numbers`. */
async function orderIn(page: Page, stage: string, numbers: number[]): Promise<number[]> {
  const labels = await column(page, stage)
    .getByRole('article')
    .evaluateAll((articles) => articles.map((article) => article.getAttribute('aria-label') ?? ''));
  return labels
    .map((label) => Number(/^#(\d+) /.exec(label)?.[1]))
    .filter((number) => numbers.includes(number));
}

/**
 * Drags `from` by its task number and lets go over the top part of `to`, in small steps, the way
 * a hand does (the board only starts a drag after the pointer has moved a few pixels).
 */
async function drag(page: Page, from: Locator, number: number, to: Locator): Promise<void> {
  const handle = from.getByText(`#${number}`, { exact: true });
  // Earlier specs fill the columns: bring both ends on screen (each column scrolls on its own).
  await handle.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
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

/** Hovers the card and ticks its checkbox (shown on hover). */
async function select(where: Locator, number: number): Promise<void> {
  await where.hover();
  await where.getByRole('checkbox', { name: `Selecionar a tarefa ${number}` }).check();
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: dark theme, no tabs, no board tab,
  // done columns collapsed.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null, openDoneStages: [] },
  });
  await context.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  await page.reload();
  // A dedicated board keeps interaction tests independent of the shared seed's paginated backlog.
  const person = await marcio(page);
  const response = await page.request.post('/api/v1/boards', {
    data: { name: 'Kanban interaction fixture', memberIds: [person.id] },
  });
  expect(response.ok()).toBe(true);
  const board = (await response.json()) as { id: string; name: string };
  seed.boardId = board.id;
  seed.boardName = board.name;
  for (const stage of [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Pausada', timeBehaviour: 'paused' },
    { name: 'Entregue', timeBehaviour: 'done' },
    { name: 'Abortada', timeBehaviour: 'done', isAborted: true },
  ]) {
    const created = await page.request.post(`/api/v1/boards/${board.id}/stages`, { data: stage });
    expect(created.ok()).toBe(true);
  }
});

test('dragging moves a card to another column and reorders inside one; both survive reload', async ({
  page,
}) => {
  const working = await stageId(page, 'Trabalhando');
  const first = await createTask(page, 'Arrastar: primeira', { stageId: working });
  const second = await createTask(page, 'Arrastar: segunda', { stageId: working });
  const fromBacklog = await createTask(page, 'Arrastar: do Backlog');
  await page.goto(`/boards/${seed.boardId}`);

  // From the Backlog onto the first card of Trabalhando: it goes there, in that place.
  const target = card(page, 'Trabalhando', first, 'Arrastar: primeira');
  await drag(page, card(page, 'Backlog', fromBacklog, 'Arrastar: do Backlog'), fromBacklog, target);
  await expect(card(page, 'Trabalhando', fromBacklog, 'Arrastar: do Backlog')).toBeVisible();
  await expect.poll(() => task(page, fromBacklog).then((moved) => moved.stageId)).toBe(working);
  await expect
    .poll(() => orderIn(page, 'Trabalhando', [first, second, fromBacklog]))
    .toEqual([fromBacklog, first, second]);

  // Inside Trabalhando: the second card goes above the first.
  await drag(
    page,
    card(page, 'Trabalhando', second, 'Arrastar: segunda'),
    second,
    card(page, 'Trabalhando', first, 'Arrastar: primeira'),
  );
  await expect
    .poll(() => orderIn(page, 'Trabalhando', [first, second, fromBacklog]))
    .toEqual([fromBacklog, second, first]);

  await page.reload();
  await expect(card(page, 'Trabalhando', first, 'Arrastar: primeira')).toBeVisible();
  expect(await orderIn(page, 'Trabalhando', [first, second, fromBacklog])).toEqual([
    fromBacklog,
    second,
    first,
  ]);
});

test('the keyboard moves a card too: Space on its handle, an arrow, Space', async ({ page }) => {
  const working = await stageId(page, 'Trabalhando');
  const title = 'Mover pelo teclado';
  const number = await createTask(page, title, { stageId: working });
  await page.goto(`/boards/${seed.boardId}`);

  const handle = card(page, 'Trabalhando', number, title).getByRole('button', {
    name: `Arrastar a tarefa ${number}`,
  });
  await handle.focus();
  await page.keyboard.press('Space');
  await expect(handle).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  // While carried, the card already shows in the column it would land in.
  await expect(card(page, 'Pausada', number, title)).toBeVisible();
  await page.keyboard.press('Space');

  await expect(card(page, 'Pausada', number, title)).toBeVisible();
  await expect
    .poll(() => task(page, number).then((moved) => moved.stageId))
    .toBe(await stageId(page, 'Pausada'));
});

test('dragging onto the collapsed Entregue asks before creating the next chained task', async ({
  page,
}) => {
  const title = 'Arrastar para entregar';
  const number = await createTask(page, title, {
    followups: [{ typeId: await typeId(page, 'Revisão') }],
  });
  await page.request.patch('/api/v1/me/preferences', { data: { openDoneStages: [] } });
  await page.goto(`/boards/${seed.boardId}`);

  await drag(page, card(page, 'Backlog', number, title), number, collapsedColumn(page, 'Entregue'));
  const prompt = page.getByRole('alertdialog', {
    name: `Criar a próxima tarefa: [REVISÃO] ${number} - ${title}?`,
  });
  await expect(prompt).toBeVisible();
  await expect
    .poll(() => task(page, number).then((moved) => moved.stageId))
    .toBe(await stageId(page, 'Entregue'));
  await prompt.getByRole('button', { name: 'Agora não' }).click();
  await expect(prompt).toHaveCount(0);
});

test('Nova tarefa nesta coluna in the ⋯ opens the form on that stage; no + or bottom row', async ({
  page,
}) => {
  await page.goto(`/boards/${seed.boardId}`);
  // The prototype's columns have neither a header + nor a "Nova tarefa" row at the bottom.
  await expect(page.getByRole('main').getByRole('button', { name: /^Nova tarefa/ })).toHaveCount(0);

  await column(page, 'Pausada').getByRole('button', { name: 'Opções da coluna Pausada' }).click();
  await page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Criada pelo menu da coluna');
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    column(page, 'Pausada').getByRole('article', { name: /Criada pelo menu da coluna$/ }),
  ).toBeVisible();
});

test('the top bar Nova tarefa opens the form on the board, in its Backlog', async ({ page }) => {
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(pickerField(form, 'Quadro')).toHaveText(seed.boardName);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Criada pela barra do topo');
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    column(page, 'Backlog').getByRole('article', { name: /Criada pela barra do topo$/ }),
  ).toBeVisible();
});

test('Buscar na board keeps only matching cards across the board', async ({ page }) => {
  const working = await stageId(page, 'Trabalhando');
  const wanted = await createTask(page, 'Busca: relatório de vendas', { stageId: working });
  const other = await createTask(page, 'Busca: outra coisa', { stageId: working });
  await page.goto(`/boards/${seed.boardId}`);
  await expect(card(page, 'Trabalhando', other, 'Busca: outra coisa')).toBeVisible();

  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill('relatorio');
  await expect(card(page, 'Trabalhando', wanted, 'Busca: relatório de vendas')).toBeVisible();
  await expect(card(page, 'Trabalhando', other, 'Busca: outra coisa')).toHaveCount(0);
  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board', exact: true })
    .fill(`#${other}`);
  await expect(card(page, 'Trabalhando', other, 'Busca: outra coisa')).toBeVisible();
});

test('a card shows its type and switches urgent with its flag', async ({ page }) => {
  const working = await stageId(page, 'Trabalhando');
  const title = 'Cartão com tipo';
  const number = await createTask(page, title, {
    stageId: working,
    typeId: await typeId(page, 'Desenvolvimento'),
  });
  await page.goto(`/boards/${seed.boardId}`);
  const item = card(page, 'Trabalhando', number, title);
  // The type's short name, with the full name in its title (TypeChip).
  await expect(item.getByText('DEV', { exact: true })).toBeVisible();
  await expect(item.getByTitle('Tipo: Desenvolvimento')).toBeVisible();

  await item.getByRole('button', { name: `Marcar a tarefa ${number} como urgente` }).click();
  const unmark = item.getByRole('button', { name: `Tirar a urgência da tarefa ${number}` });
  await expect(unmark).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() =>
      getJson<{ isUrgent: boolean }>(page, `/api/v1/tasks/${number}`).then((t) => t.isUrgent),
    )
    .toBe(true);
  await unmark.click();
  await expect(
    item.getByRole('button', { name: `Marcar a tarefa ${number} como urgente` }),
  ).toBeVisible();
});

test('selecting three cards shows the bar; Adicionar alocados assigns all three', async ({
  page,
}) => {
  const titles = ['Selecionar: um', 'Selecionar: dois', 'Selecionar: três'];
  const numbers: number[] = [];
  for (const title of titles) numbers.push(await createTask(page, title));
  const person = await marcio(page);
  await page.goto(`/boards/${seed.boardId}`);

  for (const [i, number] of numbers.entries()) {
    await select(card(page, 'Backlog', number, titles[i]!), number);
  }
  const bar = page.getByRole('toolbar', { name: '3 tarefas selecionadas' });
  await expect(bar).toBeVisible();
  await expect(bar.getByText('3 tarefas selecionadas')).toBeVisible();
  await expectAaContrast(page, 'selection bar (dark)');
  await page.screenshot({ path: screenshot('selection-bar') });
  // The theme button keeps the selection (a reload would not).
  await page.getByRole('button', { name: 'Mudar para o tema claro' }).click();
  await expectAaContrast(page, 'selection bar (light)');
  await page.screenshot({ path: screenshot('selection-bar-light') });
  await page.getByRole('button', { name: 'Mudar para o tema escuro' }).click();

  await bar.getByRole('button', { name: 'Alocados' }).click();
  await page.getByRole('menuitem', { name: 'Adicionar alocados' }).click();
  const dialog = page.getByRole('dialog', { name: 'Adicionar alocados' });
  await expect(dialog.getByText('Vale para 3 tarefas.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: person.name }).check();
  await dialog.getByRole('button', { name: 'Aplicar' }).click();
  await expect(dialog).toHaveCount(0);

  for (const number of numbers) {
    await expect
      .poll(() => task(page, number).then((made) => made.assignees.map((a) => a.id)))
      .toContain(person.id);
  }
  // The bar closes after the action, and × clears a new selection.
  await expect(bar).toHaveCount(0);
  await select(card(page, 'Backlog', numbers[0]!, titles[0]!), numbers[0]!);
  const oneSelected = page.getByRole('toolbar', { name: '1 tarefa selecionada' });
  await oneSelected.getByRole('button', { name: 'Limpar a seleção' }).click();
  await expect(oneSelected).toHaveCount(0);
});

test('the column ⋯ selects every card of the column; Esc clears the selection', async ({
  page,
}) => {
  const paused = await stageId(page, 'Pausada');
  await createTask(page, 'Coluna: um', { stageId: paused });
  const last = await createTask(page, 'Coluna: dois', { stageId: paused });
  await page.goto(`/boards/${seed.boardId}`);
  await expect(card(page, 'Pausada', last, 'Coluna: dois')).toBeVisible();
  const count = await column(page, 'Pausada').getByRole('article').count();

  await column(page, 'Pausada').getByRole('button', { name: 'Opções da coluna Pausada' }).click();
  await page
    .getByRole('menu', { name: 'Opções da coluna Pausada' })
    .getByRole('menuitem', { name: 'Selecionar todas as tarefas da coluna' })
    .click();
  const label = `${count} tarefas selecionadas`;
  await expect(page.getByRole('toolbar', { name: label })).toBeVisible();
  for (const box of await column(page, 'Pausada').getByRole('checkbox').all()) {
    await expect(box).toBeChecked();
  }

  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: label })).toHaveCount(0);
});

test('Apagar in the bar asks first, with the count, then the cards are gone', async ({ page }) => {
  const one = await createTask(page, 'Apagar em massa: um');
  const two = await createTask(page, 'Apagar em massa: dois');
  await page.goto(`/boards/${seed.boardId}`);
  await select(card(page, 'Backlog', one, 'Apagar em massa: um'), one);
  await select(card(page, 'Backlog', two, 'Apagar em massa: dois'), two);

  await page
    .getByRole('toolbar', { name: '2 tarefas selecionadas' })
    .getByRole('button', { name: 'Apagar' })
    .click();
  const confirm = page.getByRole('alertdialog', { name: 'Apagar tarefas' });
  await expect(confirm.getByText('Vale para 2 tarefas.')).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await expect(card(page, 'Backlog', one, 'Apagar em massa: um')).toBeVisible();

  await page
    .getByRole('toolbar', { name: '2 tarefas selecionadas' })
    .getByRole('button', { name: 'Apagar' })
    .click();
  await confirm.getByRole('button', { name: 'Apagar' }).click();
  await expect(card(page, 'Backlog', one, 'Apagar em massa: um')).toHaveCount(0);
  await expect(card(page, 'Backlog', two, 'Apagar em massa: dois')).toHaveCount(0);
});

test('Entregar tarefas asks once for every next task, and says which were refused', async ({
  page,
}) => {
  const review = await typeId(page, 'Revisão');
  const one = await createTask(page, 'Entrega em massa: um', { followups: [{ typeId: review }] });
  const two = await createTask(page, 'Entrega em massa: dois', { followups: [{ typeId: review }] });
  const done = await createTask(page, 'Entrega em massa: já entregue', {
    stageId: await stageId(page, 'Entregue'),
  });
  await openDoneColumns(page);
  await page.goto(`/boards/${seed.boardId}`);
  await select(card(page, 'Backlog', one, 'Entrega em massa: um'), one);
  await select(card(page, 'Backlog', two, 'Entrega em massa: dois'), two);
  await select(card(page, 'Entregue', done, 'Entrega em massa: já entregue'), done);

  await page
    .getByRole('toolbar', { name: '3 tarefas selecionadas' })
    .getByRole('button', { name: 'Entregar tarefas' })
    .click();
  await page
    .getByRole('alertdialog', { name: 'Entregar tarefas' })
    .getByRole('button', { name: 'Entregar' })
    .click();

  const prompt = page.getByRole('alertdialog', { name: 'Criar as próximas tarefas?' });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByText(`[REVISÃO] ${one} - Entrega em massa: um`)).toBeVisible();
  await expect(prompt.getByText(`[REVISÃO] ${two} - Entrega em massa: dois`)).toBeVisible();
  await prompt.getByRole('button', { name: 'Agora não' }).click();

  await expect(card(page, 'Entregue', one, 'Entrega em massa: um')).toBeVisible();
  await expect(card(page, 'Entregue', two, 'Entrega em massa: dois')).toBeVisible();
  const report = page.getByRole('status').filter({ hasText: 'recusada' });
  await expect(report).toContainText('2 alteradas');
  await expect(report).toContainText(`#${done}`);
});

/** Checks AA and saves a screenshot in the dark theme, then in the light one, and goes back to dark. */
async function checkBothThemes(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expectAaContrast(page, `${name} (dark)`);
  await page.screenshot({ path: screenshot(`${name}-dark`) });
  await page.getByRole('button', { name: 'Mudar para o tema claro' }).click();
  await expectAaContrast(page, `${name} (light)`);
  await page.screenshot({ path: screenshot(`${name}-light`) });
  await page.getByRole('button', { name: 'Mudar para o tema escuro' }).click();
}

test('Entregue starts collapsed with its count; opening and collapsing it is remembered', async ({
  page,
}) => {
  const title = 'Já entregue, coluna recolhida';
  const number = await createTask(page, title, { stageId: await stageId(page, 'Entregue') });
  await page.request.patch('/api/v1/me/preferences', { data: { openDoneStages: [] } });
  await page.goto(`/boards/${seed.boardId}`);

  // Collapsed: a narrow strip with the count, and none of its cards.
  const strip = collapsedColumn(page, 'Entregue');
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute('aria-expanded', 'false');
  expect((await strip.boundingBox())!.width).toBeLessThan(60);
  await expect(column(page, 'Entregue')).toHaveCount(0);
  await checkBothThemes(page, 'done-collapsed');

  // Opening shows the column and its tasks, and survives a reload.
  await strip.click();
  await expect(card(page, 'Entregue', number, title)).toBeVisible();
  await page.reload();
  await expect(card(page, 'Entregue', number, title)).toBeVisible();
  // Its header is the name, the count and the collapse arrow (done-open.html); for a board admin
  // a ⋯ too, with only the column's own entries (board-columns.spec.ts), no task actions. Like
  // every column, its tasks are searched on the server by the board's shared search.
  const entregue = column(page, 'Entregue');
  await expect(
    page
      .getByRole('complementary', { name: 'Filtros', exact: true })
      .getByRole('searchbox', { name: 'Buscar na board' }),
  ).toBeVisible();
  await entregue.getByRole('button', { name: 'Opções da coluna Entregue' }).click();
  const menu = page.getByRole('menu', { name: 'Opções da coluna Entregue' });
  await expect(menu.getByRole('menuitem', { name: 'Mover para a direita' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await checkBothThemes(page, 'done-open');

  // Collapsing puts the strip back, also after a reload.
  await page.getByRole('button', { name: 'Recolher a coluna Entregue' }).click();
  await expect(collapsedColumn(page, 'Entregue')).toBeVisible();
  await page.reload();
  await expect(collapsedColumn(page, 'Entregue')).toBeVisible();
  await expect(column(page, 'Entregue')).toHaveCount(0);
});

test('columns keep the prototype width instead of stretching to fill the screen', async ({
  page,
}) => {
  await page.goto(`/boards/${seed.boardId}`);
  const backlog = (await column(page, 'Backlog').boundingBox())!;
  const working = (await column(page, 'Trabalhando').boundingBox())!;
  expect(Math.round(backlog.width)).toBe(284);
  expect(Math.round(working.width)).toBe(300);
});

test('the board with typed, urgent and assigned cards reaches AA in both themes', async ({
  page,
}) => {
  const person = await marcio(page);
  const working = await stageId(page, 'Trabalhando');
  await createTask(page, 'Revisar o contrato de suporte', {
    stageId: working,
    typeId: await typeId(page, 'Revisão'),
    assigneeIds: [person.id],
    desiredDueAt: '2026-12-04T15:00:00.000Z',
    isUrgent: true,
  });
  await createTask(page, 'Backlog urgente com pessoa', {
    isUrgent: true,
    assigneeIds: [person.id],
  });
  // A few ordinary cards in several columns, so the screenshots show a working board.
  const { items: projects } = await getJson<{ items: { id: string }[] }>(
    page,
    '/api/v1/projects?limit=100',
  );
  const project = projects[0]!.id;
  await createTask(page, 'Revisar retorno da API de cobrança', {
    stageId: working,
    projectId: project,
    typeId: await typeId(page, 'Desenvolvimento'),
    assigneeIds: [person.id],
    desiredDueAt: '2026-12-01T15:00:00.000Z',
  });
  await createTask(page, 'Ajuste na geração de e-mails', {
    stageId: await stageId(page, 'Pausada'),
    projectId: project,
    typeId: await typeId(page, 'Teste'),
  });
  await createTask(page, 'Tela de pedidos: exportar em CSV', { projectId: project });
  await page.request.patch('/api/v1/me/preferences', { data: { openDoneStages: [] } });
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('article', { name: /Revisar o contrato de suporte$/ })).toBeVisible();

  await expectAaContrast(page, 'board (dark)');
  await page.screenshot({ path: screenshot('board-dark') });
  await page.getByRole('button', { name: 'Mudar para o tema claro' }).click();
  await expectAaContrast(page, 'board (light)');
  await page.screenshot({ path: screenshot('board-light') });
  await page.getByRole('button', { name: 'Mudar para o tema escuro' }).click();
});
