// Regression: a board, and Eu, must not download every task. With real data (Sprint 161: 1,888
// tasks, 1,808 delivered) the board paged through all of them, 100 at a time, before it drew: 19
// requests, and 134 requests and about 21 s on a 13,000-task board. Now every column loads 30
// cards in its board order and "Carregar mais 20" the next ones. The seeded "Sprint grande"
// (support/big-board.ts) has 2,000 tasks: 200 open in Trabalhando, 1,800 delivered or aborted.
// Each test prints what it measured, so the numbers in the plan can be checked again.
import { expect, test, type Page, type Request } from '@playwright/test';
import { BIG_BOARD } from './support/big-board-size.js';
import { pickIn } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

const isTaskList = (request: Request) => {
  const path = new URL(request.url()).pathname;
  // Filter-option lookups contain metadata, never task pages; keep them out of the page budget.
  // Eu reads its list from /tasks/rows (Eu speed, 2026-12-10).
  return (
    path === '/api/v1/tasks' ||
    path === '/api/v1/tasks/cards' ||
    path === '/api/v1/tasks/rows' ||
    path === '/api/v1/tasks/count'
  );
};

/** The task list requests the page makes from now on. */
function watchTaskRequests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (request) => {
    if (isTaskList(request)) seen.push(request);
  });
  return seen;
}

/**
 * Prints the requests, the time to the first card (which includes the dev server's module
 * loading, the same before and after) and the time spent getting the tasks: from the first task
 * request to the last answer.
 */
async function report(name: string, requests: Request[], startedAt: number): Promise<void> {
  const firstDraw = Date.now() - startedAt;
  const spans = await Promise.all(
    requests.map(async (request) => {
      await request.response();
      const timing = request.timing();
      return { start: timing.startTime, end: timing.startTime + timing.responseEnd };
    }),
  );
  const starts = spans.map((span) => span.start);
  const ends = spans.map((span) => span.end);
  const taskTime = spans.length === 0 ? 0 : Math.max(...ends) - Math.min(...starts);
  console.log(
    `${name}: ${requests.length} task requests, tasks loaded in ${Math.round(taskTime)} ms, ` +
      `first draw after ${firstDraw} ms`,
  );
  for (const request of requests) {
    const url = new URL(request.url());
    console.log(`  ${url.pathname}${url.search}`);
  }
}

test.describe('loading a board with 2,000 tasks', () => {
  test.beforeEach(async ({ page }) => {
    await logIn(page, seed.bigBoard.person);
  });

  test('the board draws 30 cards per column and the server’s counts, and Carregar mais adds 20', async ({
    page,
  }) => {
    const requests = watchTaskRequests(page);
    const startedAt = Date.now();
    await page.goto(`/boards/${seed.bigBoard.boardId}`);
    const working = page.getByRole('region', { name: 'Trabalhando' });
    await expect(working.getByRole('article').first()).toBeVisible();
    await report('board', requests, startedAt);

    // 30 of the 200 open tasks, the header counts all of them, and the rest wait for a click.
    await expect(working.getByRole('article')).toHaveCount(30);
    await expect(working.getByText(String(BIG_BOARD.openTasks), { exact: true })).toBeVisible();
    const collapsed = (stage: string, count: number) =>
      page.getByRole('button', { name: `${stage}, ${count} tarefas, coluna recolhida: abrir` });
    await expect(collapsed('Entregue', BIG_BOARD.deliveredTasks)).toBeVisible();
    await expect(collapsed('Abortada', BIG_BOARD.abortedTasks)).toBeVisible();

    // The columns ask for cards: what a card shows, never a task's description (owner request
    // 2026-12-09: big boards opened too slowly).
    const columnPages = requests.filter((request) => request.url().includes('/tasks/cards?'));
    expect(columnPages.length).toBeGreaterThan(0);
    const cards = (
      await Promise.all(
        columnPages.map(async (request) => {
          const body = (await (await request.response())!.json()) as {
            items: Record<string, unknown>[];
          };
          return body.items;
        }),
      )
    ).flat();
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card).not.toHaveProperty('description');

    // One page per loaded column (Backlog, Trabalhando, Pausada); nothing delivered. Counted once
    // each: when the live socket subscribes after the pages came, it reloads them, so no change
    // made in between is missed (live/LiveConnection.tsx).
    const pages = new Set(requests.map((request) => request.url()));
    expect(pages.size).toBeLessThanOrEqual(3);
    expect(requests.length).toBeLessThanOrEqual(2 * pages.size);

    await working.getByRole('button', { name: 'Carregar mais 20 (de 170)' }).click();
    await expect(working.getByRole('article')).toHaveCount(50);
    await expect(working.getByRole('button', { name: 'Carregar mais 20 (de 150)' })).toBeVisible();
  });

  test('an opened Entregue loads the newest 30 deliveries, then 20 more', async ({ page }) => {
    await page.goto(`/boards/${seed.bigBoard.boardId}`);
    await expect(
      page.getByRole('region', { name: 'Trabalhando' }).getByRole('article').first(),
    ).toBeVisible();
    const requests = watchTaskRequests(page);
    const startedAt = Date.now();
    await page
      .getByRole('button', {
        name: `Entregue, ${BIG_BOARD.deliveredTasks} tarefas, coluna recolhida: abrir`,
      })
      .click();
    const delivered = page.getByRole('region', { name: 'Entregue' });
    const boxes = delivered.getByRole('article');
    // The newest delivery is the highest number of the Entregue tasks (big-board.ts).
    const newest = BIG_BOARD.firstNumber + BIG_BOARD.openTasks + BIG_BOARD.deliveredTasks - 1;
    await expect(boxes.first()).toContainText(`#${newest}`);
    await report('open Entregue', requests, startedAt);
    await expect(boxes).toHaveCount(30);
    await expect(
      delivered.getByText(String(BIG_BOARD.deliveredTasks), { exact: true }),
    ).toBeVisible();

    await delivered.getByRole('button', { name: 'Carregar mais 20 (de 1.570)' }).click();
    await expect(boxes).toHaveCount(50);
    expect(
      requests.filter((request) => request.url().includes('order=newestInStage')),
    ).toHaveLength(2);
    // A loaded delivery can be selected for a bulk action, like any card.
    await boxes.first().hover();
    await delivered.getByRole('checkbox', { name: `Selecionar a tarefa ${newest}` }).check();
    await expect(page.getByText('1 tarefa selecionada')).toBeVisible();
    await page.getByRole('button', { name: 'Limpar a seleção' }).click();

    // Closed again for the other tests: the person's open done columns are a preference.
    await delivered.getByRole('button', { name: 'Recolher a coluna Entregue' }).click();
  });

  test('the board search finds a delivery that is not loaded, by its number', async ({ page }) => {
    await page.goto(`/boards/${seed.bigBoard.boardId}`);
    await page
      .getByRole('button', {
        name: `Entregue, ${BIG_BOARD.deliveredTasks} tarefas, coluna recolhida: abrir`,
      })
      .click();
    const delivered = page.getByRole('region', { name: 'Entregue' });
    const boxes = delivered.getByRole('article');
    await expect(boxes).toHaveCount(30);

    // The oldest delivery: far below the 30 newest that are loaded.
    const oldest = BIG_BOARD.firstNumber + BIG_BOARD.openTasks;
    const search = page
      .getByRole('complementary', { name: 'Filtros', exact: true })
      .getByRole('searchbox', { name: 'Buscar na board' });
    await search.fill(String(oldest));
    await expect(delivered.getByText('1 tarefa encontrada')).toBeVisible();
    await expect(boxes).toHaveCount(1);
    await expect(boxes.first()).toContainText(`#${oldest}`);

    // Clearing the box brings back the paged list.
    await search.fill('');
    await expect(boxes).toHaveCount(30);
    await delivered.getByRole('button', { name: 'Recolher a coluna Entregue' }).click();
  });

  test('Eu draws the person’s open tasks without downloading every task they can see', async ({
    page,
  }) => {
    const requests = watchTaskRequests(page);
    const startedAt = Date.now();
    await page.goto('/eu');
    const list = page.getByRole('list', { name: 'Tarefas para mim' });
    await expect(list.getByRole('listitem').first()).toBeVisible();
    await report('eu', requests, startedAt);

    const tabs = page.getByRole('tablist', { name: 'Suas tarefas' }).getByRole('tab');
    await expect(tabs.first()).toContainText(String(BIG_BOARD.openTasks));
    // One assigned-task page and four scoped SQL counts, never every task on the board.
    // Each at most twice: the live socket reads them again after subscribing.
    for (const request of requests) {
      expect(request.url()).toMatch(/assignedTo=|createdBy=|followedBy=/);
    }
    expect(requests.length).toBeLessThanOrEqual(2 * 5);
  });

  test('Eu asks for delivered tasks only when the list shows them, 30 then 20 more', async ({
    page,
  }) => {
    const requests = watchTaskRequests(page);
    await page.goto('/eu');
    const list = page.getByRole('list', { name: 'Tarefas para mim' });
    await expect(list.getByRole('listitem').first()).toBeVisible();
    const deliveredRequests = () =>
      requests.filter((request) => request.url().includes('stageKind=done'));
    expect(deliveredRequests()).toHaveLength(0);

    await pickIn(page.locator('body'), 'Situação', 'Entregues');
    await expect(list.getByRole('listitem')).toHaveCount(30);
    expect(deliveredRequests()).toHaveLength(1);

    await page.getByRole('button', { name: 'Carregar mais 20 entregues' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(50);
    expect(deliveredRequests()).toHaveLength(2);
  });
});
