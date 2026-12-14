// Regression: play on a Backlog card started the timer but left the task in Backlog. Spec §19's
// Play rule, through the browser: play moves a not-counting or paused task to the working stage
// (Trabalhando) with its timer running, on the board and on the task screen, and the card moves
// on another person's screen too. Every play button (board, task screen, Eu) calls the same
// `/timer/start`, whose rules the API tests cover (play-moves.regression.test.ts).
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

async function stageId(page: Page, name: string): Promise<string> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  return board.stages.find((stage) => stage.name === name)!.id;
}

async function newTask(page: Page, title: string, assigneeIds: string[] = []): Promise<Task> {
  return postTask<Task>(page, { boardId: seed.boardId, title, assigneeIds });
}

/**
 * The board's Backlog, searched down to one task: a new task goes to the end of its column, and
 * after the rest of the suite the seeded Backlog has more than the 30 cards a column first shows.
 */
async function backlogShowing(page: Page, taskNumber: number) {
  const backlog = page.getByRole('region', { name: 'Backlog' });
  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill(String(taskNumber));
  await expect(backlog.getByText('1 tarefa encontrada')).toBeVisible();
  return backlog;
}

test('play on a Backlog card moves it to Trabalhando with its timer running, live for others', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await newTask(page, 'Play no Backlog move a tarefa', [ana.id]);

  // Another person watches the board.
  const other = await browser.newContext();
  const watcher = await other.newPage();
  await logIn(watcher, seed.userB);
  await watcher.goto(`/boards/${seed.boardId}`);
  await expect(watcher.locator('.shell')).toHaveAttribute('data-live', 'live');

  await page.goto(`/boards/${seed.boardId}`);
  const backlog = await backlogShowing(page, task.number);
  await backlog.getByRole('button', { name: `Dar play na tarefa ${task.number}` }).click();

  const working = page.getByRole('region', { name: 'Trabalhando' });
  const card = working.getByRole('article').filter({ hasText: task.title });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: `Pausar tarefa ${task.number}` })).toBeVisible();
  await expect(backlog.getByText(task.title)).toHaveCount(0);

  const watched = watcher.getByRole('region', { name: 'Trabalhando' });
  await expect(watched.getByRole('article').filter({ hasText: task.title })).toBeVisible();
  await other.close();
});

test('play on the task screen moves a paused task back to Trabalhando', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await newTask(page, 'Play na tela da tarefa pausada', [ana.id]);
  await postJson(page, `/api/v1/tasks/${task.number}/move`, {
    stageId: await stageId(page, 'Pausada'),
  });
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen.getByRole('button', { name: /^Etapa atual: Pausada/ })).toBeVisible();

  await screen.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' }).click();

  await expect(screen.getByRole('button', { name: /^Etapa atual: Trabalhando/ })).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Pausar esta tarefa' })).toBeVisible();
});

test('play on a task already in Trabalhando keeps it there', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await newTask(page, 'Play em tarefa que já conta', [ana.id]);
  await postJson(page, `/api/v1/tasks/${task.number}/move`, {
    stageId: await stageId(page, 'Trabalhando'),
  });
  await page.goto(`/boards/${seed.boardId}`);
  const working = page.getByRole('region', { name: 'Trabalhando' });
  const card = working.getByRole('article').filter({ hasText: task.title });

  await card.getByRole('button', { name: `Dar play na tarefa ${task.number}` }).click();

  await expect(card.getByRole('button', { name: `Pausar tarefa ${task.number}` })).toBeVisible();
  await expect(card).toBeVisible();
});

// Regression: play on a task nobody was assigned to counted the time but left it "Ninguém
// alocado". Play assigns the person who pressed it, in the same command as the timer.
test('play on a task nobody has assigns you, live on the task screen, with the timer running', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const task = await newTask(page, 'Play em tarefa sem alocado');

  // The same person has the task open in another window: it learns of the change live.
  const other = await browser.newContext();
  const taskPage = await other.newPage();
  await logIn(taskPage, seed.userA);
  await taskPage.goto(`/tasks/${task.number}`);
  const screen = taskPage.getByRole('main').locator('.task-screen');
  await expect(screen.getByText('Ninguém alocado.')).toBeVisible();
  await expect(taskPage.locator('.shell')).toHaveAttribute('data-live', 'live');

  await page.goto(`/boards/${seed.boardId}`);
  const backlog = await backlogShowing(page, task.number);
  await backlog
    .getByRole('button', { name: `Atribuir a tarefa ${task.number} a você e dar play` })
    .click();

  const card = page
    .getByRole('region', { name: 'Trabalhando' })
    .getByRole('article')
    .filter({ hasText: task.title });
  await expect(card.getByRole('button', { name: `Pausar tarefa ${task.number}` })).toBeVisible();

  const assignees = screen.getByRole('list', { name: 'Alocados' });
  await expect(assignees).toContainText(seed.userA.name);
  await expect(screen.getByText('Ninguém alocado.')).toHaveCount(0);
  await expect(screen.getByRole('button', { name: 'Pausar esta tarefa' })).toBeVisible();
  await other.close();
});

// Regression (owner, 2026-12-14, task 64308): the task was saved on its screen (Urgente) and,
// within seconds, played. Play assigned the person and moved the task to Trabalhando, but the
// screen kept showing Backlog: the save's "already up to date" covered every echo of the task for
// five seconds, Play's move included, so the task itself was never read again (live/ownWrites.ts).
test('play on the task screen just after a save there still shows it in Trabalhando', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await newTask(page, 'Play logo depois de salvar');
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen.getByRole('button', { name: /^Etapa atual: Backlog/ })).toBeVisible();
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');

  const urgent = screen.getByRole('button', { name: 'Urgente', exact: true });
  await urgent.click();
  await expect(urgent).toHaveAttribute('aria-pressed', 'true');
  await screen.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' }).click();

  await expect(screen.getByRole('button', { name: 'Pausar esta tarefa' })).toBeVisible();
  await expect(screen.getByRole('list', { name: 'Alocados' })).toContainText(seed.userA.name);
  await expect(screen.getByRole('button', { name: /^Etapa atual: Trabalhando/ })).toBeVisible();
  await postJson(page, `/api/v1/tasks/${task.number}/timer/pause`, {});
});

// Regression: Registro said "deu play em outra tarefa e o cronômetro daqui parou" without naming
// it. Now: "pausou o trabalho na tarefa ao iniciar a #N Título", the task as a link.
test('Registro names the task a switch started, as a link to it', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const first = await newTask(page, 'Trabalho deixado', [ana.id]);
  const second = await newTask(page, 'Trabalho iniciado depois', [ana.id]);
  await postJson(page, `/api/v1/tasks/${first.number}/timer/start`, {});
  await postJson(page, `/api/v1/tasks/${second.number}/timer/start`, {});

  await page.goto(`/tasks/${first.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('tab', { name: /^Registro/ }).click();
  const linkName = `#${second.number} ${second.title}`;
  // Both views of Registro: Lista, then Árvore.
  for (const [view, rowClass] of [
    ['Lista', '.task-log__what'],
    ['Árvore', '.task-tree__what'],
  ] as const) {
    await screen.getByRole('button', { name: view, exact: true }).click();
    const sentence = screen
      .locator(rowClass)
      .filter({ hasText: 'pausou o trabalho na tarefa ao iniciar a' });
    await expect(sentence.getByRole('link', { name: linkName })).toBeVisible();
    await expect(screen.locator(rowClass).filter({ hasText: /cronômetro/i })).toHaveCount(0);
  }

  await screen.locator('.task-tree__what').getByRole('link', { name: linkName }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${second.number}$`));
  await postJson(page, `/api/v1/tasks/${second.number}/timer/pause`, {});
});
