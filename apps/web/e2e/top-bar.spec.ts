// The top bar and the tab strip as the Fluxo prototype draws them (blk-dark.html, tab-dark.html):
// the Quadros link, the notifications bell, the connection line only when the live socket is lost,
// and "Todas / Só as minhas" on the board's strip. (The strip has no + for a new task any more:
// tab-strip-overflow.spec.ts checks that the top bar's Nova tarefa is the way.)
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { searchColumn } from './support/board.js';
import { logIn, people, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/v2/${name}.png`, import.meta.url));

async function signedIn(browser: Browser, user: typeof seed.userA): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, user);
  return page;
}

async function openBoard(page: Page): Promise<void> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

test('the top bar has Quadros on the left and no "Ao vivo" label while connected', async ({
  browser,
}) => {
  const page = await signedIn(browser, seed.userB);
  await openBoard(page);

  const bar = page.getByRole('banner');
  await bar.getByRole('link', { name: 'Quadros' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await openBoard(page);
  await expect(bar.getByText('Ao vivo')).toHaveCount(0);
  await expect(bar.getByRole('status', { name: 'Conexão ao vivo' })).toHaveCount(0);

  await page.context().close();
});

test('a lost live connection shows in the top bar until it comes back', async ({ browser }) => {
  const page = await signedIn(browser, seed.userB);
  let connectionCut = true;
  await page.routeWebSocket('**/api/v1/live', (socket) => {
    if (connectionCut) {
      void socket.close();
      return;
    }
    socket.connectToServer();
  });
  await openBoard(page);

  const connection = page.getByRole('banner').getByRole('status', { name: 'Conexão ao vivo' });
  await expect(connection).toHaveText('Reconectando…');

  connectionCut = false;
  await expect(connection).toHaveCount(0, { timeout: 15_000 });

  await page.context().close();
});

test('the bell shows a new notification live and opens its task, marking it read', async ({
  browser,
}) => {
  const ana = await signedIn(browser, seed.userA);
  const marcio = await signedIn(browser, seed.userB);
  const { marcio: marcioPerson } = await people(ana);
  await openBoard(marcio);
  const bell = marcio.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  // Start from nothing unread: earlier specs may have told Márcio about other tasks.
  await bell.click();
  const readAll = marcio
    .getByRole('dialog', { name: 'Notificações' })
    .getByRole('button', { name: 'Marcar todas como lidas' });
  if (await readAll.isEnabled()) await readAll.click();
  await expect(bell).toHaveAccessibleName('Notificações');
  await marcio.keyboard.press('Escape');

  // Ana assigns Márcio: his bell lights up without a reload.
  const task = await postJson<{ number: number }>(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tarefa avisada pelo sino',
    assigneeIds: [marcioPerson.id],
  });
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');

  await bell.click();
  const panel = marcio.getByRole('dialog', { name: 'Notificações' });
  const item = panel.getByRole('link', {
    name: `${seed.userA.name} atribuiu você a #${task.number}`,
  });
  await expect(item).toBeVisible();
  await marcio.screenshot({ path: screenshot('notifications-dark') });

  await item.click();
  await expect(marcio).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  const strip = marcio.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: new RegExp(`^#${task.number} `) })).toBeVisible();
  await expect(bell).toHaveAccessibleName('Notificações');

  // "Marcar todas como lidas" clears every unread one.
  await postJson(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Outra tarefa avisada',
    assigneeIds: [marcioPerson.id],
  });
  await expect(bell).toHaveAccessibleName('Notificações, 1 nova');
  await bell.click();
  await panel.getByRole('button', { name: 'Marcar todas como lidas' }).click();
  await expect(bell).toHaveAccessibleName('Notificações');

  await ana.context().close();
  await marcio.context().close();
});

test('"Só as minhas" shows only my tasks on the board and is remembered', async ({ browser }) => {
  const ana = await signedIn(browser, seed.userA);
  const marcio = await signedIn(browser, seed.userB);
  const { marcio: marcioPerson } = await people(ana);
  // Both titles share "Minhas e2e", which the Backlog's search narrows to: the shared Backlog
  // holds more than its first 30 cards by now, and new ones go at its end.
  const mine = 'Minhas e2e: só do Márcio';
  const others = 'Minhas e2e: de ninguém';
  await postJson(ana, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: mine,
    assigneeIds: [marcioPerson.id],
  });
  await postJson(ana, '/api/v1/tasks', { boardId: seed.boardId, title: others });

  await openBoard(marcio);
  await searchColumn(marcio, 'Backlog', 'Minhas e2e');
  const board = marcio.getByRole('main');
  const filter = marcio.getByRole('group', { name: 'Quais tarefas mostrar' });
  await expect(filter.getByRole('button', { name: 'Todas' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(board.getByRole('link', { name: others })).toBeVisible();

  await filter.getByRole('button', { name: 'Só as minhas' }).click();
  await expect(board.getByRole('link', { name: others })).toHaveCount(0);
  await expect(board.getByRole('link', { name: mine })).toBeVisible();

  await marcio.reload();
  await expect(filter.getByRole('button', { name: 'Só as minhas' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await searchColumn(marcio, 'Backlog', 'Minhas e2e');
  await expect(board.getByRole('link', { name: mine })).toBeVisible();
  await expect(board.getByRole('link', { name: others })).toHaveCount(0);

  await filter.getByRole('button', { name: 'Todas' }).click();
  await expect(board.getByRole('link', { name: others })).toBeVisible();

  // The filter belongs to the board's strip: a task tab does not show it.
  await board.getByRole('link', { name: mine }).click();
  await expect(marcio.getByRole('heading', { name: mine })).toBeVisible();
  await expect(filter).toHaveCount(0);

  await ana.context().close();
  await marcio.context().close();
});

test('board settings sit at the right of the board strip, for admins only', async ({ browser }) => {
  const admin = await signedIn(browser, seed.userA);
  await openBoard(admin);
  await admin.getByRole('button', { name: 'Configurações do quadro' }).click();
  await expect(admin.getByRole('dialog', { name: 'Configurações do quadro' })).toBeVisible();
  await expect(admin).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));

  const member = await signedIn(browser, seed.userB);
  await openBoard(member);
  await expect(member.getByRole('group', { name: 'Quais tarefas mostrar' })).toBeVisible();
  await expect(member.getByRole('button', { name: 'Configurações do quadro' })).toHaveCount(0);

  await admin.context().close();
  await member.context().close();
});
