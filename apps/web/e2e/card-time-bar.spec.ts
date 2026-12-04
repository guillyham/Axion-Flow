// The bar of time worked against the estimate along the bottom of a board card (board.dc.html:
// the Play field is "também o cronômetro e a barra de progresso"; owner, 2026-12-03: "where is
// the visual indicator of the time spent vs left on the cards"). Checks its width, its red past
// the estimate in both themes, that it moves with a running timer, that there is none without an
// estimate, on an ongoing task, on a Backlog row, or with Play hidden; and saves the cards, dark
// and light, in e2e/screenshots/card-time-bar/ to compare with renders/l-dark.html and
// l-board.html.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { logIn, people, postJson, seed } from './support/session.js';

type Board = { id: string };
type Task = { number: number; title: string };

const HOUR = 3600;
let boardId: string;
const tasks = {} as Record<
  'half' | 'over' | 'noEstimate' | 'ongoing' | 'running' | 'backlog',
  Task
>;

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/card-time-bar/${name}.png`, import.meta.url));

/** Today as the browser counts it, the day a manual entry lands on. */
async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  boardId = (await postJson<Board>(page, '/api/v1/boards', { name: 'Barra de tempo' })).id;
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const workedOn = await today(page);
  const task = async (title: string, body: object, workedSeconds: number) => {
    const made = await postJson<Task>(page, '/api/v1/tasks', {
      boardId,
      title,
      assigneeIds: [ana.id],
      ...body,
    });
    if (workedSeconds > 0) {
      await postJson(page, `/api/v1/tasks/${made.number}/time-entries`, {
        workedOn,
        durationSeconds: workedSeconds,
        note: null,
      });
    }
    return made;
  };
  const inWorking = { stageId: working.id };
  // The prototype's "4h10 de 8h" card (52%) and its "4h38 de 4h" one, red.
  tasks.half = await task('Metade da estimativa', { ...inWorking, estimateMinutes: 480 }, 15_000);
  tasks.over = await task('Passou da estimativa', { ...inWorking, estimateMinutes: 240 }, 16_680);
  tasks.noEstimate = await task('Sem estimativa', inWorking, HOUR);
  tasks.ongoing = await task('Tarefa contínua', { ...inWorking, isOngoing: true }, HOUR);
  // One minute of estimate: a running timer moves the bar by more than 1% a second.
  tasks.running = await task('Cronômetro rodando', { ...inWorking, estimateMinutes: 1 }, 0);
  tasks.backlog = await task('No Backlog', { estimateMinutes: 240 }, HOUR);
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Visiting a board makes it the person's board tab; give the other specs back the seeded one.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await postJson(page, `/api/v1/tasks/${tasks.running.number}/timer/pause`, {}).catch(() => {});
  await setPreferences(page, {
    boardId: seed.boardId,
    theme: 'dark',
    hiddenCardFieldsByBoard: {},
  });
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

const cardOf = (page: Page, task: Task) =>
  page.getByRole('article', { name: new RegExp(`^#${task.number} `) });

const barOf = (card: Locator) => card.getByRole('progressbar');

/** How much of the bar's width its fill takes, 0 to 1. */
async function fillShare(bar: Locator): Promise<number> {
  return bar.evaluate((element) => {
    const fill = element.firstElementChild as HTMLElement;
    return fill.getBoundingClientRect().width / element.getBoundingClientRect().width;
  });
}

/** The fill's colour, and what a colour token resolves to on this page, both as rgb(). */
async function fillColour(bar: Locator): Promise<string> {
  return bar.evaluate((element) => getComputedStyle(element.firstElementChild!).backgroundColor);
}

async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.background = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, token);
}

test('a card fills its bar with the share of the estimate worked, green', async ({ page }) => {
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, tasks.half);
  await expect(card).toContainText('4h10 de 8h');
  const bar = barOf(card);
  await expect(bar).toHaveAttribute(
    'aria-label',
    `Tempo trabalhado em relação à estimativa da tarefa ${tasks.half.number}`,
  );
  await expect(bar).toHaveAttribute('aria-valuenow', '52');
  await expect(bar).toHaveAttribute('aria-valuemin', '0');
  await expect(bar).toHaveAttribute('aria-valuemax', '100');
  await expect(bar).toHaveAttribute('aria-valuetext', '4h10 de 8h');
  expect(await fillShare(bar)).toBeCloseTo(0.52, 2);
  expect(await fillColour(bar)).toBe(await tokenColour(page, '--color-live'));
});

test('past the estimate the bar is full and red, in dark and in light', async ({ page }) => {
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme });
    await page.goto(`/boards/${boardId}`);
    const bar = barOf(cardOf(page, tasks.over));
    await expect(bar).toHaveAttribute('aria-valuenow', '100');
    await expect(bar).toHaveAttribute('aria-valuetext', '4h38 de 4h, estimativa excedida');
    expect(await fillShare(bar)).toBeCloseTo(1, 2);
    expect(await fillColour(bar)).toBe(await tokenColour(page, '--color-urgent'));
  }
  await setPreferences(page, { theme: 'dark' });
});

test('a running timer moves the bar while the board is open', async ({ page }) => {
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, tasks.running);
  await expect(barOf(card)).toHaveAttribute('aria-valuenow', '0');
  await card.getByRole('button', { name: `Dar play na tarefa ${tasks.running.number}` }).click();
  await expect
    .poll(async () => Number(await barOf(card).getAttribute('aria-valuenow')), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(5);
  await card.getByRole('button', { name: `Pausar tarefa ${tasks.running.number}` }).click();
});

test('no bar without an estimate, on an ongoing task or on a Backlog row', async ({ page }) => {
  await page.goto(`/boards/${boardId}`);
  await expect(cardOf(page, tasks.noEstimate)).toContainText('1h');
  await expect(barOf(cardOf(page, tasks.noEstimate))).toHaveCount(0);
  await expect(cardOf(page, tasks.ongoing)).toContainText('1h');
  await expect(barOf(cardOf(page, tasks.ongoing))).toHaveCount(0);
  await expect(cardOf(page, tasks.backlog)).toContainText('4h estimadas');
  await expect(barOf(cardOf(page, tasks.backlog))).toHaveCount(0);
});

test('hiding Play in Personalizar cards hides the bar with the timer', async ({ page }) => {
  await setPreferences(page, { hiddenCardFieldsByBoard: { [boardId]: ['play'] } });
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, tasks.half);
  await expect(card).toBeVisible();
  await expect(card.getByText('4h10 de 8h')).toHaveCount(0);
  await expect(barOf(card)).toHaveCount(0);
  await setPreferences(page, { hiddenCardFieldsByBoard: {} });
});

test('the cards with their bars, dark and light, for the prototype comparison', async ({
  page,
}) => {
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme });
    await page.goto(`/boards/${boardId}`);
    const column = page.getByRole('region', { name: 'Trabalhando' });
    await expect(barOf(cardOf(page, tasks.half))).toBeVisible();
    await expect(barOf(cardOf(page, tasks.over))).toBeVisible();
    await column.screenshot({ path: screenshot(`column-${theme}`) });
    await cardOf(page, tasks.half).screenshot({ path: screenshot(`card-half-${theme}`) });
    await cardOf(page, tasks.over).screenshot({ path: screenshot(`card-over-${theme}`) });
  }
  await setPreferences(page, { theme: 'dark' });
});
