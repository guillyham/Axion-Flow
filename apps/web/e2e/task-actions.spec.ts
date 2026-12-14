// Task actions (plan: delivery 1, Task W2; spec §22 and §26): the new-task form, "Criar a partir
// desta", the card and task-screen menu (Abrir em janela, Criar a partir desta, Copiar link,
// Apagar; owner, 2026-12-09) and the delivery prompt. Delivering never creates the next chained task
// by itself: the prompt asks, and a pending follow-up keeps its Criar button.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import type { E2eSeed } from './support/api-server.js';
import { findInColumn } from './support/board.js';
import { pickIn, pickerField } from './support/pickers.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

type TaskType = { id: string; name: string };
type Person = { id: string; username: string; name: string };
type Task = {
  number: number;
  title: string;
  stageId: string;
  description: string | null;
  assignees: { id: string; name: string }[];
  createdFrom: { number: number } | null;
  chain: { followups: { typeName: string; maxDurationMinutes: number | null }[] };
};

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

async function people(page: Page): Promise<{ ana: Person; marcio: Person }> {
  const { items } = await getJson<{ items: Person[] }>(page, '/api/v1/users?limit=100');
  const find = (username: string) => items.find((person) => person.username === username)!;
  return { ana: find(seed.userA.username), marcio: find(seed.userB.username) };
}

async function typeId(page: Page, name: string): Promise<string> {
  const { items } = await getJson<{ items: TaskType[] }>(page, '/api/v1/task-types');
  return items.find((type) => type.name === name)!.id;
}

/** A task made through the API, for the tests that are about what comes after creating it. */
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

/**
 * The seeded board's tasks titled exactly `title`. The server searches for the title's words: the
 * shared board holds more tasks than one page by the time these specs run.
 */
async function tasksTitled(page: Page, title: string): Promise<Task[]> {
  const search = encodeURIComponent(title);
  const { items } = await getJson<{ items: Task[] }>(
    page,
    `/api/v1/tasks?boardId=${seed.boardId}&search=${search}&limit=100`,
  );
  return items.filter((task) => task.title === title);
}

function card(page: Page, stage: string, number: number, title: string): Locator {
  return page
    .getByRole('region', { name: stage })
    .getByRole('article', { name: `#${number} ${title}` });
}

/** The card, looked up through its column's search (support/board.ts). */
async function shownCard(
  page: Page,
  stage: string,
  number: number,
  title: string,
): Promise<Locator> {
  await findInColumn(page, stage, number);
  return card(page, stage, number, title);
}

async function openMenu(where: Locator, number: number): Promise<Locator> {
  await where.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  return where.page().getByRole('menu', { name: `Ações da tarefa ${number}` });
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: dark theme, no task tabs, done
  // columns collapsed.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], openDoneStages: [] },
  });
  await context.close();
});

test('the new-task form creates a task with two people where it was opened', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  await page.goto(`/boards/${seed.boardId}`);

  // "Nova tarefa nesta coluna" in the column's ⋯ opens the form on this board.
  await page
    .getByRole('region', { name: 'Trabalhando' })
    .getByRole('button', { name: 'Opções da coluna Trabalhando' })
    .click();
  await page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  await expect(pickerField(form, 'Quadro')).toHaveText(seed.boardName);

  const title = 'Tela de contratos com filtro';
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await form.getByRole('button', { name: /^Alocados/ }).click();
  const assignees = form.getByRole('group', { name: 'Alocados' });
  await assignees.getByRole('checkbox', { name: ana.name }).check();
  await assignees.getByRole('checkbox', { name: marcio.name }).check();
  await expect(form.getByRole('button', { name: /^Alocados/ })).toHaveAccessibleName(
    new RegExp(`^Alocados Você ?${marcio.name}$`),
  );
  await expectAaContrast(page, 'new-task form (dark)');
  await page.screenshot({ path: screenshot('new-task-form') });

  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  // The card is in the column the form was opened on and shows both people.
  const created = (await tasksTitled(page, title))[0]!;
  const newCard = card(page, 'Trabalhando', created.number, title);
  await expect(newCard.getByRole('list', { name: 'Alocados' }).getByRole('listitem')).toHaveText([
    new RegExp(ana.name),
    new RegExp(marcio.name),
  ]);
  expect(created.chain.followups).toEqual([]);
  await context.close();
});

test('Criar a partir desta opens the form filled from the task, linked to it', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const title = 'Original para criar a partir';
  const number = await createTask(page, title, {
    description: 'Texto do original',
    assigneeIds: [marcio.id],
    typeId: await typeId(page, 'Desenvolvimento'),
  });
  await page.goto(`/boards/${seed.boardId}`);

  const menu = await openMenu(await shownCard(page, 'Backlog', number, title), number);
  await expectAaContrast(page, 'card menu (dark)');
  await page.screenshot({ path: screenshot('card-menu') });
  await menu.getByRole('menuitem', { name: 'Criar a partir desta' }).click();

  const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${number}` });
  await expect(form.getByRole('textbox', { name: 'Título da tarefa' })).toHaveValue(title);
  await expect(form.getByRole('textbox', { name: 'Descrição' })).toHaveText('Texto do original');
  await expect(form.getByRole('button', { name: /^Alocados/ })).toContainText(marcio.name);
  await expect(pickerField(form, 'Tipo')).toHaveText('Desenvolvimento');

  // The person edits before saving; the new task opens in its window, linked to the original.
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Feita a partir do original');
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  const window = page.getByRole('dialog', { name: /^Tarefa \d+$/ });
  await expect(window.getByRole('heading', { level: 1 })).toHaveText('Feita a partir do original');
  await expect(window.getByText(`criada a partir da #${number}`)).toBeVisible();
  const made = (await tasksTitled(page, 'Feita a partir do original'))[0]!;
  expect(made.createdFrom).toEqual({ number });
  expect(made.description).toBe('<p>Texto do original</p>');
  expect(made.assignees.map((person) => person.id)).toEqual([marcio.id]);
  await context.close();
});

// Bug 2026-12-14 (owner): the copy left the task's tags behind.
test("Criar a partir desta brings the task's tags along", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const tagIds: string[] = [];
  for (const name of ['Copiar tag e2e um', 'Copiar tag e2e dois']) {
    const res = await page.request.post('/api/v1/tags', { data: { name } });
    expect(res.ok()).toBe(true);
    tagIds.push(((await res.json()) as { id: string }).id);
  }
  const title = 'Original com tags para copiar';
  const number = await createTask(page, title, { typeId: await typeId(page, 'Desenvolvimento') });
  const tagged = await page.request.put(`/api/v1/tasks/${number}/tags`, { data: { tagIds } });
  expect(tagged.ok()).toBe(true);
  await page.goto(`/boards/${seed.boardId}`);

  const menu = await openMenu(await shownCard(page, 'Backlog', number, title), number);
  await menu.getByRole('menuitem', { name: 'Criar a partir desta' }).click();
  const form = page.getByRole('dialog', { name: `Nova tarefa a partir da #${number}` });
  await expect(form.getByText('Copiar tag e2e um', { exact: true })).toBeVisible();
  await expect(form.getByText('Copiar tag e2e dois', { exact: true })).toBeVisible();

  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Cópia com as tags');
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /^Tarefa \d+$/ })).toBeVisible();
  const made = (await tasksTitled(page, 'Cópia com as tags'))[0]!;
  const copy = await getJson<{ tags: { id: string }[] }>(page, `/api/v1/tasks/${made.number}`);
  expect(copy.tags.map((tag) => tag.id).sort()).toEqual([...tagIds].sort());
  await context.close();
});

test('delivering asks before creating the next chained task; Agora não leaves Criar', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const title = 'Entrega com revisão';
  const number = await createTask(page, title, {
    followups: [{ typeId: await typeId(page, 'Revisão') }],
  });
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');

  // Entregar on the task screen: the prompt asks, nothing is created yet.
  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  const followupTitle = `[REVISÃO] ${number} - ${title}`;
  const prompt = page.getByRole('alertdialog', {
    name: `Criar a próxima tarefa: ${followupTitle}?`,
  });
  await expect(prompt).toBeVisible();
  await expectAaContrast(page, 'delivery prompt (dark)');
  await page.screenshot({ path: screenshot('delivery-prompt') });
  await prompt.getByRole('button', { name: 'Agora não' }).click();
  await expect(prompt).toHaveCount(0);
  expect(await tasksTitled(page, followupTitle)).toEqual([]);

  expect((await getJson<{ stageName: string }>(page, `/api/v1/tasks/${number}`)).stageName).toBe(
    'Entregue',
  );

  // The chain panel keeps the pending follow-up, with Criar.
  const chain = screen.getByRole('region', { name: 'Tarefas encadeadas' });
  await chain.getByRole('button', { name: 'Criar a tarefa seguinte Revisão' }).click();
  await expect(chain.getByRole('link', { name: followupTitle })).toBeVisible();
  const followup = (await tasksTitled(page, followupTitle))[0]!;
  await page.goto(`/boards/${seed.boardId}`);
  await expect(await shownCard(page, 'Backlog', followup.number, followupTitle)).toBeVisible();
  await context.close();
});

test('the delivery prompt shows from the stage stepper too, and Criar creates the follow-up', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const title = 'Entrega pelo stepper';
  const number = await createTask(page, title, {
    followups: [{ typeId: await typeId(page, 'Teste') }],
  });
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('button', { name: /^Etapa atual: Backlog\./ }).click();
  await screen.getByRole('menuitemradio', { name: /Entregue/ }).click();

  const followupTitle = `[TESTE] ${number} - ${title}`;
  const prompt = page.getByRole('alertdialog', {
    name: `Criar a próxima tarefa: ${followupTitle}?`,
  });
  await prompt.getByRole('button', { name: 'Criar' }).click();
  await expect(prompt).toHaveCount(0);
  await expect(
    screen.getByRole('region', { name: 'Tarefas encadeadas' }).getByRole('link', {
      name: followupTitle,
    }),
  ).toBeVisible();
  expect(await tasksTitled(page, followupTitle)).toHaveLength(1);

  // Light theme: the prompt reaches AA too (a second delivery would not ask, so redeliver one).
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  const second = await createTask(page, 'Entrega no tema claro', {
    followups: [{ typeId: await typeId(page, 'Teste') }],
  });
  await page.goto(`/tasks/${second}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await openMenu(screen, second);
  await expectAaContrast(page, 'task menu (light)');
  await page.keyboard.press('Escape');
  // The task screen delivers with its Entregar button; its ⋯ menu has no Entregar tarefa.
  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expectAaContrast(page, 'delivery prompt (light)');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Agora não' }).click();
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  await context.close();
});

test('a second Criar on the same follow-up says it already exists', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const title = 'Entregue duas vezes';
  const number = await createTask(page, title, {
    followups: [{ typeId: await typeId(page, 'Revisão') }],
  });
  await page.goto(`/tasks/${number}`);
  await page
    .getByRole('main')
    .locator('.task-screen')
    .getByRole('button', { name: 'Entregar', exact: true })
    .click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toBeVisible();

  // Someone else creates it meanwhile (another browser, the chain panel).
  const { followups } = (
    await getJson<{ chain: { followups: { id: string }[] } }>(page, `/api/v1/tasks/${number}`)
  ).chain;
  expect((await page.request.post(`/api/v1/followups/${followups[0]!.id}/create`)).ok()).toBe(true);

  await prompt.getByRole('button', { name: 'Criar' }).click();
  await expect(prompt.getByText('Essa tarefa seguinte já tinha sido criada.')).toBeVisible();
  await prompt.getByRole('button', { name: 'Fechar' }).click();
  await expect(prompt).toHaveCount(0);
  const copies = await tasksTitled(page, `[REVISÃO] ${number} - ${title}`);
  expect(copies).toHaveLength(1);
  await context.close();
});

test('Apagar asks first, then the card is gone; from the task window too', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const title = 'Tarefa para apagar';
  const number = await createTask(page, title);
  await page.goto(`/boards/${seed.boardId}`);

  let menu = await openMenu(await shownCard(page, 'Backlog', number, title), number);
  await menu.getByRole('menuitem', { name: 'Apagar' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Apagar a tarefa #${number}?` });
  await expect(confirm).toContainText('Ela some do quadro; o histórico fica guardado.');
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await expect(card(page, 'Backlog', number, title)).toBeVisible();

  menu = await openMenu(await shownCard(page, 'Backlog', number, title), number);
  await menu.getByRole('menuitem', { name: 'Apagar' }).click();
  await confirm.getByRole('button', { name: 'Apagar' }).click();
  await expect(card(page, 'Backlog', number, title)).toHaveCount(0);
  expect((await page.request.get(`/api/v1/tasks/${number}`)).status()).toBe(404);

  // From the task window: the window closes and the card goes.
  const other = await createTask(page, 'Apagar pela janela');
  await page.goto(`/boards/${seed.boardId}?task=${other}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${other}` });
  menu = await openMenu(window, other);
  // Esc closes the menu, not the window.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(window).toBeVisible();
  menu = await openMenu(window, other);
  await menu.getByRole('menuitem', { name: 'Apagar' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar' }).click();
  await expect(window).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(card(page, 'Backlog', other, 'Apagar pela janela')).toHaveCount(0);
  await context.close();
});
