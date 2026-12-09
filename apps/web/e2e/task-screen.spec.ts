// The task screen (plan: delivery 1, Task W1; spec §25 "Task window"): the window over the board
// and the task tab are one component, so they show the same screen; the window adds only its thin
// bar. Changes made in one are what the other shows.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import type { E2eSeed } from './support/api-server.js';
import { findInColumn } from './support/board.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

type TaskType = { id: string; name: string };
type Person = { id: string; username: string; name: string };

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

/** A task on the seeded board with Ana assigned and a chain of two follow-ups. */
async function createTask(page: Page, title: string, assigneeId: string): Promise<number> {
  const res = await page.request.post('/api/v1/tasks', {
    data: {
      boardId: seed.boardId,
      projectId: seed.project.id,
      title,
      typeId: await typeId(page, 'Desenvolvimento'),
      assigneeIds: [assigneeId],
      followups: [
        { typeId: await typeId(page, 'Revisão') },
        { typeId: await typeId(page, 'Teste') },
      ],
    },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { number: number }).number;
}

/**
 * The screen's accessibility tree, minus what may differ between the tab and the window: the
 * ticking "Salvo há …".
 */
async function screenTree(screen: Locator): Promise<string> {
  const tree = await screen.ariaSnapshot();
  return tree.replace(/Salvo (há \d+ \w+|agora)/g, 'Salvo');
}

/**
 * "Mover para mini janela" is in the tab's top row, and in the window's own bar, outside its task
 * screen (TaskTopRow.tsx, TaskWindow.tsx): the one place where the two screens differ.
 */
function withoutMoveToMini(tree: string): string {
  return tree
    .split('\n')
    .filter((line) => line.trim() !== '- button "Mover para mini janela"')
    .join('\n');
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: default theme, no task tabs.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await context.close();
});

test('the window and the tab show the same task screen, and a change in one shows in the other', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const title = 'Tela da tarefa na janela e na aba';
  const number = await createTask(page, title, ana.id);

  // The window: "Abrir em janela" on the card, over the board. The new card is at the end of the
  // shared Backlog, past its first 30, so it is found by its number.
  await page.goto(`/boards/${seed.boardId}`);
  const backlog = page.getByRole('region', { name: 'Backlog' });
  await findInColumn(page, 'Backlog', number);
  await backlog
    .getByRole('article', { name: `#${number} ${title}` })
    .getByRole('button', { name: `Abrir em janela a tarefa ${number}` })
    .click();
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}\\?task=${number}$`));
  await expect(window.locator('.task-window__bar').getByText(seed.boardName)).toBeVisible();
  const inWindow = window.locator('.task-screen');
  await expect(inWindow.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(inWindow.getByRole('button', { name: /^Etapa atual: Backlog\./ })).toBeVisible();
  const assigneesInWindow = inWindow.getByRole('list', { name: 'Alocados' });
  await expect(assigneesInWindow.getByRole('listitem')).toHaveText([new RegExp(ana.name)]);
  await expectAaContrast(page, 'task window (dark)');

  // Assign Márcio in the window. Esc closes the list of people first, not the window.
  await inWindow.getByRole('button', { name: 'Alocar pessoas' }).click();
  await page.getByRole('checkbox', { name: marcio.name }).check();
  await expect(assigneesInWindow.getByRole('listitem')).toHaveText([
    new RegExp(ana.name),
    new RegExp(marcio.name),
  ]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox', { name: marcio.name })).toHaveCount(0);
  await expect(window).toBeVisible();
  await page.screenshot({ path: screenshot('task-window') });

  // "Abrir em aba": the same task in its tab, with the change, also after a reload.
  await window.getByRole('link', { name: 'Abrir em aba' }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  const inTab = page.getByRole('main').locator('.task-screen');
  await expect(inTab.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(inTab.getByRole('button', { name: /^Etapa atual: Backlog\./ })).toBeVisible();
  await expect(inTab.getByRole('list', { name: 'Alocados' }).getByRole('listitem')).toHaveText([
    new RegExp(ana.name),
    new RegExp(marcio.name),
  ]);
  // What a person (and a screen reader) gets from the screen, part for part.
  const tabTree = await screenTree(inTab);
  const tabDetailsWidth = (await inTab.getByRole('complementary').boundingBox())!.width;
  await page.screenshot({ path: screenshot('task-tab') });

  // Back on the board, the window again: the very same screen, part for part.
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await strip.getByRole('link', { name: seed.boardName }).click();
  await findInColumn(page, 'Backlog', number);
  await backlog
    .getByRole('article', { name: `#${number} ${title}` })
    .getByRole('button', { name: `Abrir em janela a tarefa ${number}` })
    .click();
  await expect(inWindow.getByRole('list', { name: 'Alocados' }).getByRole('listitem')).toHaveText([
    new RegExp(ana.name),
    new RegExp(marcio.name),
  ]);
  expect(tabTree).toContain('- button "Mover para mini janela"');
  await expect(window.getByRole('button', { name: 'Mover para mini janela' })).toBeVisible();
  expect(await screenTree(inWindow)).toEqual(withoutMoveToMini(tabTree));
  expect((await inWindow.getByRole('complementary').boundingBox())!.width).toBe(tabDetailsWidth);

  // Light theme: the window still reaches AA.
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(window).toBeVisible();
  await expectAaContrast(page, 'task window (light)');
  await page.screenshot({ path: screenshot('task-window-light') });

  // Esc closes the window and leaves the board where it was.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(backlog).toBeVisible();
  await context.close();
});

test('the task screen edits the title, description, urgency, stage and chain', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const number = await createTask(page, 'Título antes de editar', ana.id);
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const heading = screen.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Título antes de editar');
  // The day it was created, with its year: dd/mm/aa.
  const today = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  }).format(new Date());
  await expect(screen.getByText(`#${number}, criada por ${ana.name} em ${today}`)).toBeVisible();

  // Title: the pencil edits; clicking the text expands it.
  await heading.getByRole('button', { name: 'Editar o título', exact: true }).click();
  const titleBox = screen.getByRole('textbox', { name: 'Título da tarefa' });
  await titleBox.fill('Título depois de editar');
  await titleBox.press('Enter');
  await expect(heading).toHaveText('Título depois de editar');

  // Description: the prompt opens the rich-text editor; Concluir saves (clicking elsewhere does
  // not: each save is an entry in Registro, task/Description.tsx).
  const description = screen.getByRole('textbox', { name: 'Descrição da tarefa' });
  await screen.getByRole('button', { name: 'Escreva aqui o que precisa ser feito.' }).click();
  await expect(description).toBeFocused();
  await page.keyboard.type('Primeira linha');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Segunda linha');
  await screen.getByRole('button', { name: 'Concluir' }).click();
  await expect
    .poll(
      async () =>
        (await getJson<{ description: string }>(page, `/api/v1/tasks/${number}`)).description,
    )
    .toBe('<p>Primeira linha</p><p>Segunda linha</p>');

  // Urgent.
  const urgent = screen.getByRole('button', { name: 'Urgente' });
  await expect(urgent).toHaveAttribute('aria-pressed', 'false');
  await urgent.click();
  await expect(urgent).toHaveAttribute('aria-pressed', 'true');

  // Stage: the next one with the arrow, any one from the list.
  await screen.getByRole('button', { name: 'Avançar para Trabalhando' }).click();
  await expect(screen.getByRole('button', { name: /^Etapa atual: Trabalhando\./ })).toBeVisible();
  await screen.getByRole('button', { name: /^Etapa atual: Trabalhando\./ }).click();
  await screen
    .getByRole('menu', { name: `Etapas do quadro ${seed.boardName}` })
    .getByRole('menuitemradio', { name: 'Pausada' })
    .click();
  await expect(screen.getByRole('button', { name: /^Etapa atual: Pausada\./ })).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Voltar para Trabalhando' })).toBeEnabled();

  // Chain: each follow-up still to be created has Criar; the first one is created from here.
  const chain = screen.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(chain.getByRole('button', { name: /^Criar / })).toHaveCount(2);
  await chain.getByRole('button', { name: 'Criar a tarefa seguinte Revisão' }).click();
  await expect(
    chain.getByRole('link', { name: `[REVISÃO] ${number} - Título depois de editar` }),
  ).toBeVisible();
  await expect(chain.getByRole('button', { name: /^Criar / })).toHaveCount(1);

  // Everything was saved: a reload shows it.
  await page.reload();
  await expect(heading).toHaveText('Título depois de editar');
  await expect(description.locator('p')).toHaveText(['Primeira linha', 'Segunda linha']);
  await expect(urgent).toHaveAttribute('aria-pressed', 'true');
  await expect(screen.getByRole('button', { name: /^Etapa atual: Pausada\./ })).toBeVisible();
  await expectAaContrast(page, 'task tab after edits (dark)');
  await page.screenshot({ path: screenshot('task-tab-edited') });
  await context.close();
});
