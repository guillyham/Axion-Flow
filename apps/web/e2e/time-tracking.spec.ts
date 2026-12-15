// The timer and time registration, through the browser (spec §15, §24): play on a board card, the
// clock ticking, pause, and the task's total; a second person sees the timer start and stop live,
// without reloading. Then Ajustar tempo on the task screen saves a manual adjustment that shows in
// the total and in the history.
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  createPerson,
  getJson,
  logIn,
  people,
  postJson,
  postTask,
  seed,
} from './support/session.js';

async function openBoard(browser: Browser, user: typeof seed.userA, boardId = seed.boardId) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, user);
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  // The live connection is up before anything happens, so the second person misses nothing.
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');
  return { page, close: () => context.close() };
}

async function createTask(page: Page, title: string, boardId = seed.boardId): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId,
    title,
  });
  return task.number;
}

test('play on a card ticks, pause stops it, and the other person sees both live', async ({
  browser,
  page,
}) => {
  // A fresh person has no saved shift or time off. Shared settings fixtures must not freeze this clock.
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const account = {
    username: `live-timer-${Date.now()}`,
    name: 'Live timer person',
    password: 'synthetic-live-timer-password',
  };
  const person = await createPerson<{ id: string }>(page, {
    ...account,
    role: 'member',
  });
  const fixture = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Live timer fixture',
    memberIds: [person.id, marcio.id],
  });
  await postJson(page, `/api/v1/boards/${fixture.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const a = await openBoard(browser, account, fixture.id);
  const b = await openBoard(browser, seed.userB, fixture.id);
  const title = 'Trabalho ao vivo';
  const number = await createTask(a.page, title, fixture.id);
  // A card in Trabalhando: Backlog rows offer "Atribuir a você e dar play" instead (board.dc.html).
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    a.page,
    `/api/v1/boards/${fixture.id}`,
  );
  const working = board.stages.find((stage) => stage.name === 'Trabalhando')!;
  await postJson(a.page, `/api/v1/tasks/${number}/move`, { stageId: working.id });
  const cardA = a.page.getByRole('article').filter({ hasText: title });
  const cardB = b.page.getByRole('article').filter({ hasText: title });
  await expect(cardB).toBeVisible();

  // A gives play: the button turns into pause and the clock counts up.
  await cardA.getByRole('button', { name: `Dar play na tarefa ${number}` }).click();
  const pauseButton = cardA.getByRole('button', { name: `Pausar tarefa ${number}` });
  await expect(pauseButton).toBeVisible();
  const clock = cardA.locator('.card-timer__clock');
  await expect(clock).toHaveText(/^0:00:0\d$/);
  const firstReading = await clock.textContent();
  await expect(clock).not.toHaveText(firstReading ?? '');

  // B sees whose timer runs on the card, without reloading.
  const runningForA = cardB.getByRole('img', {
    name: `${account.name} trabalhando agora`,
  });
  await expect(runningForA).toBeVisible();

  // A pauses: the card is back to play, and B's running mark goes away.
  await pauseButton.click();
  await expect(cardA.getByRole('button', { name: `Dar play na tarefa ${number}` })).toBeVisible();
  await expect(runningForA).toHaveCount(0);

  // The task keeps the time counted, stopped.
  await a.page.goto(`/tasks/${number}`);
  const play = a.page.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' });
  await expect(play).toHaveAttribute('data-running', 'false');
  const counted = await a.page.request.get(`/api/v1/tasks/${number}/time`);
  expect(((await counted.json()) as { workedSeconds: number }).workedSeconds).toBeGreaterThan(0);

  await a.close();
  await b.close();
});

test('Ajustar tempo adds time to the task, and lists it in the history with who did it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Ajuste de tempo salvo');
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const time = screen.getByRole('region', { name: 'Tempo nesta tarefa' });
  await expect(time).toContainText('0h00');

  await screen.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar tempo' });
  await dialog.getByLabel('Horas').fill('1');
  await dialog.getByLabel('Minutos').fill('30');
  await dialog.getByRole('button', { name: 'Aplicar' }).click();

  await expect(dialog).toContainText(`#${number} · total atual 1h30`);
  const history = dialog.getByRole('region', { name: 'Histórico de ajustes desta tarefa' });
  await expect(history).toContainText('+1:30');
  await expect(history).toContainText(seed.userA.name);
  await page.keyboard.press('Escape');
  await expect(time).toContainText('1h30');

  // An oversized deduction stops at zero without blocking the person.
  await screen.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  await dialog.getByRole('button', { name: 'Subtrair tempo' }).click();
  await dialog.getByLabel('Horas').fill('2');
  await expect(dialog.getByRole('button', { name: 'Aplicar' })).toBeEnabled();
  await expect(dialog).toContainText('Seu total neste dia após o ajuste: 0h00');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Aplicar' }).click();
  await expect(dialog).toContainText('total atual 0h00');
});
