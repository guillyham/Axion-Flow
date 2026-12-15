// Every main screen, its modals and its menus at seven window sizes, from a full-HD monitor down
// to a phone (owner, 2026-12-03: "screen resolution needs to be looked at in depth on all screens").
// The owner's own examples, at about 450×670: the column ⋯ menu opened up over the browser's
// toolbar, cut off at the top; the card ⋯ menu sat over the neighbouring cards; the board's
// columns and the top bar overflowed sideways.
//
// At each size the walk opens each screen and layer and runs the geometry checks of
// support/layout-problems.ts: layers inside the window, no sideways page scroll, modal buttons
// within reach, no text cut without an ellipsis. It collects every problem before failing, so one
// run lists them all. Screenshots go to e2e/screenshots/viewport-sweep/<size>/ for review.
//
// It also walks the cards' time bars, Capacidade, Meu perfil (Ao abrir uma tarefa), the not-found
// pages, the notifications panel's system switch, a wide mini window's side panel and Eu ›
// Automações with its guided form.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { moveToTopOfColumn } from './support/board.js';
import { layoutProblems } from './support/layout-problems.js';
import { pickerField } from './support/pickers.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { openEquipesUnfolded } from './support/teams.js';

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 450, height: 670 },
  { width: 375, height: 812 },
] as const;

type Board = { id: string; stages: { id: string; name: string }[] };

/** A title long enough to need an ellipsis on a card, in a tab and in a window's heading. */
const LONG_TITLE =
  '[REVISÃO] 52993 - Implementar melhorias nos avisos de envio do painel de pedidos';

const screenshotFolder = (size: string) =>
  fileURLToPath(new URL(`./screenshots/viewport-sweep/${size}/`, import.meta.url));

/**
 * One walk at one window size: `check` records the problems of the page as it is now, under the
 * name of the state; `open` runs the steps that reach a state and records a failure to reach it
 * as a problem too (a button pushed off a small window is exactly what the sweep looks for).
 */
class Walk {
  readonly problems: string[] = [];
  /** Problems already listed: the same broken thing seen again from the next state is one problem. */
  private readonly seen = new Set<string>();
  private shot = 0;

  constructor(
    private readonly page: Page,
    private readonly size: string,
  ) {}

  async check(state: string): Promise<void> {
    await settle(this.page);
    this.shot += 1;
    const file = `${String(this.shot).padStart(2, '0')}-${state.replace(/[^a-z0-9]+/gi, '-')}.png`;
    await this.page.screenshot({ path: screenshotFolder(this.size) + file });
    for (const problem of await layoutProblems(this.page)) {
      if (this.seen.has(problem)) continue;
      this.seen.add(problem);
      this.problems.push(`${state}: ${problem}`);
    }
  }

  async open(state: string, steps: () => Promise<void>): Promise<void> {
    try {
      await steps();
    } catch (error) {
      this.problems.push(`${state}: could not open (${String(error).split('\n')[0]})`);
      await this.page.screenshot({ path: `${screenshotFolder(this.size)}failed-${state}.png` });
      return;
    }
    await this.check(state);
  }
}

/** Waits for the page to stop loading and for fonts and the next two frames. */
async function settle(page: Page): Promise<void> {
  await page
    .getByText(/^Carregando[.…]*$/)
    .first()
    .waitFor({ state: 'hidden', timeout: 5_000 })
    .catch(() => {});
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

/** Closes whatever menu or layer is open, the way a person does. */
async function closeLayers(page: Page, times = 1): Promise<void> {
  for (let index = 0; index < times; index += 1) await page.keyboard.press('Escape');
}

const banner = (page: Page) => page.getByRole('banner');
const column = (page: Page, stage: string) =>
  page.getByRole('region', { name: stage, exact: true });

/** How long a page may take to show its data while other suites load the same machine. */
const LOADED_UNDER_LOAD = 30_000;

/**
 * The seeded board with its cards in: each column fetches its own tasks, so the header can count
 * them before the cards arrive, and a step acting on a card must wait for it, not for the column.
 */
async function openTheBoard(page: Page): Promise<void> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('article', { name: new RegExp(`^#${taskNumber} `) })).toBeVisible({
    timeout: LOADED_UNDER_LOAD,
  });
}

async function walkTheBoard(walk: Walk, page: Page, taskNumber: number): Promise<void> {
  await page.goto('/boards');
  await walk.check('boards-list');

  await walk.open('board', async () => {
    await openTheBoard(page);
  });

  await walk.open('board-column-menu', async () => {
    await column(page, 'Backlog').getByRole('button', { name: 'Opções da coluna Backlog' }).click();
    await expect(page.getByRole('menu', { name: 'Opções da coluna Backlog' })).toBeVisible();
  });
  await closeLayers(page);

  await walk.open('board-card-menu', async () => {
    await column(page, 'Backlog')
      .getByRole('button', { name: `Ações da tarefa ${taskNumber}` })
      .click();
    await expect(page.getByRole('menu', { name: `Ações da tarefa ${taskNumber}` })).toBeVisible();
  });
  await closeLayers(page);

  // The rightmost open column (the done column starts folded), and a full card in it.
  await walk.open('board-last-column-menu', async () => {
    const button = column(page, 'Pausada').getByRole('button', {
      name: 'Opções da coluna Pausada',
    });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(page.getByRole('menu', { name: 'Opções da coluna Pausada' })).toBeVisible();
  });
  await closeLayers(page);

  await walk.open('board-full-card-menu', async () => {
    const button = column(page, 'Pausada')
      .getByRole('button', { name: /^Ações da tarefa / })
      .first();
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(page.getByRole('menu', { name: /^Ações da tarefa / })).toBeVisible();
  });
  await closeLayers(page);

  await walk.open('board-alerts', async () => {
    await page.getByRole('button', { name: /^Alertas do quadro/ }).hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
  });
  await page.mouse.move(0, 0);

  await walk.open('board-switcher', async () => {
    await page.getByRole('button', { name: 'Trocar de quadro' }).click();
  });
  await closeLayers(page);

  await walk.open('board-settings', async () => {
    await page.getByRole('button', { name: 'Configurações do quadro' }).click();
    await expect(page.getByRole('dialog', { name: 'Configurações do quadro' })).toBeVisible();
  });
  await walkTabs(
    walk,
    page,
    page.getByRole('dialog', { name: 'Configurações do quadro' }),
    'board-settings',
  );
  await closeLayers(page);
}

/** Opens each tab of `dialog` in turn. */
/** Capacidade: the sprint's people, one opened to show its occupancy ring and load. */
async function walkCapacity(walk: Walk, page: Page): Promise<void> {
  await page.goto(`/boards/${sprintBoardId}`);
  const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
  await walk.open('board-capacity', async () => {
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    await expect(dialog).toBeVisible();
  });
  await walk.open('board-capacity-person', async () => {
    await dialog.locator('.capacity-person summary').first().click();
    await expect(dialog.locator('.occupancy-ring').first()).toBeVisible();
  });
  await closeLayers(page);
}

async function walkTabs(walk: Walk, page: Page, dialog: Locator, prefix: string): Promise<void> {
  const names = await dialog
    .getByRole('tab')
    .evaluateAll((tabs) => tabs.map((tab) => (tab.textContent ?? '').trim()))
    .catch(() => [] as string[]);
  for (const name of names) {
    await walk.open(`${prefix}-${name}`, async () => {
      await dialog.getByRole('tab', { name, exact: true }).click();
      await page.waitForTimeout(150);
    });
  }
}

async function walkTheTopBar(walk: Walk, page: Page): Promise<void> {
  await openTheBoard(page);

  await walk.open('notifications', async () => {
    await banner(page)
      .getByRole('button', { name: /^Notificações/ })
      .click();
    await expect(page.getByRole('dialog', { name: 'Notificações' })).toBeVisible();
  });
  await closeLayers(page);

  await walk.open('empresa-menu', async () => {
    await banner(page).getByRole('button', { name: 'Empresa' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
  });
  await closeLayers(page);

  // The count of open tabs shows only once they no longer fit the strip.
  const allTabs = banner(page).getByRole('button', { name: /^Ver todas as abas abertas/ });
  if (await allTabs.isVisible()) {
    await walk.open('all-tabs-menu', async () => {
      await allTabs.click();
      await expect(page.getByRole('group', { name: 'Todas as abas abertas' })).toBeVisible();
    });
    await closeLayers(page);
  }

  await walk.open('account-menu', async () => {
    await banner(page).getByRole('button', { name: 'Menu da sua conta' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
  });
  // Meu perfil and each of its sections; Preferências holds "Ao abrir uma tarefa".
  const profile = page.getByRole('dialog', { name: 'Meu perfil' });
  await walk.open('my-profile', async () => {
    await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
    await expect(profile).toBeVisible();
  });
  if (await profile.isVisible()) await walkTabs(walk, page, profile, 'my-profile');
  await closeLayers(page, 2);

  await walk.open('search', async () => {
    const field = banner(page).getByRole('combobox', { name: 'Buscar em tudo' });
    await field.click();
    await field.fill('Implementar');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.waitForTimeout(400);
  });
  await closeLayers(page, 2);

  await walk.open('ask', async () => {
    await banner(page)
      .getByRole('button', { name: 'Assistente do histórico', exact: true })
      .click();
    const panel = page.getByRole('dialog', { name: 'Assistente do histórico' });
    await expect(panel).toBeVisible();
    const field = panel.getByRole('textbox', { name: 'Sua pergunta' });
    await field.fill('quais foram as melhorias de notificações?');
    await field.press('Enter');
    await expect(panel.getByText(/Encontrei|Não encontrei|Nenhuma tarefa/).first()).toBeVisible();
  });
  await closeLayers(page);
}

async function walkNewTask(walk: Walk, page: Page): Promise<void> {
  await openTheBoard(page);
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await walk.open('new-task', async () => {
    await banner(page).getByRole('button', { name: 'Nova tarefa', exact: true }).click();
    await expect(form).toBeVisible();
  });
  await walk.open('new-task-type-picker', async () => {
    await pickerField(form, 'Tipo').click();
    await expect(form.getByRole('listbox', { name: 'Tipo', exact: true })).toBeVisible();
  });
  await closeLayers(page);
  // The dates are in the Fluxo column's first step, shown once a type is chosen.
  await form.getByRole('listbox', { name: 'Tipos de tarefa' }).getByRole('option').first().click();
  await walk.open('new-task-date-picker', async () => {
    await form.getByRole('button', { name: 'Entrega desejada: sem data. Definir' }).click();
    await expect(page.getByRole('dialog', { name: 'Escolher a entrega desejada' })).toBeVisible();
  });
  await closeLayers(page, 3);
}

async function walkTheTask(walk: Walk, page: Page, taskNumber: number): Promise<void> {
  await walk.open('task-tab', async () => {
    await page.goto(`/tasks/${taskNumber}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  await walk.open('task-stage-list', async () => {
    await page
      .getByRole('button', { name: /^Etapa atual: / })
      .first()
      .click();
    await page.waitForTimeout(150);
  });
  await closeLayers(page);

  await walk.open('task-log-tab', async () => {
    await page
      .getByRole('tab', { name: /^Registro/ })
      .first()
      .click();
  });

  await walk.open('task-actions-menu', async () => {
    await page
      .getByRole('button', { name: `Ações da tarefa ${taskNumber}` })
      .first()
      .click();
    await expect(page.getByRole('menu').first()).toBeVisible();
  });
  await closeLayers(page);

  await walk.open('task-due-date-picker', async () => {
    // "Entrega", not the header's "Entregar" (✓), which would deliver the task the walk returns to.
    await page
      .getByRole('button', { name: /^Entrega(?!r)/ })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: /^Escolher/ }).first()).toBeVisible();
  });
  await closeLayers(page);

  await openTheBoard(page);
  const window = page.getByRole('dialog', { name: `Tarefa ${taskNumber}` });
  await walk.open('task-window', async () => {
    await column(page, 'Backlog')
      .getByRole('button', { name: `Ações da tarefa ${taskNumber}` })
      .click();
    await page.getByRole('menuitem', { name: 'Abrir em janela' }).click();
    await expect(window).toBeVisible();
  });
  // Narrower than 768 px mini windows are not offered (miniWindows.ts, NARROW_WIDTH).
  const offersMiniWindows = (page.viewportSize()?.width ?? 0) >= 768;
  if (!offersMiniWindows) return;
  await walk.open('task-mini-window', async () => {
    await window.getByRole('button', { name: 'Mover para mini janela' }).click();
    await expect(page.locator('.mini-window').first()).toBeVisible();
  });
  // Wider than its stacking point (720 px) a mini window shows its details beside the
  // description, with a button to fold them. Windows are kept per person in this browser.
  const mini = page.locator('.mini-window').first();
  await walk.open('task-mini-window-wide', async () => {
    const me = await getJson<{ id: string }>(page, '/api/v1/auth/me');
    const room = page.viewportSize()!;
    const wide = {
      number: taskNumber,
      x: 16,
      y: 80,
      width: Math.min(960, room.width - 32),
      height: Math.min(640, room.height - 100),
    };
    await page.evaluate(
      ({ userId, window }) => {
        localStorage.setItem(`rr.miniWindows.${userId}`, JSON.stringify([window]));
        localStorage.removeItem(`rr.miniWindows.sidePanelCollapsed.${userId}`);
      },
      { userId: me.id, window: wide },
    );
    await openTheBoard(page);
    await expect(mini.getByRole('button', { name: 'Recolher o painel lateral' })).toBeVisible();
  });
  await walk.open('task-mini-window-side-panel', async () => {
    await mini.getByRole('button', { name: 'Recolher o painel lateral' }).click();
    await expect(mini.getByRole('button', { name: 'Mostrar o painel lateral' })).toBeVisible();
  });
  // The mini window stays open across pages until it is closed.
  await page
    .getByRole('button', { name: 'Fechar a janela' })
    .first()
    .click()
    .catch(() => {});
}

async function walkPages(walk: Walk, page: Page): Promise<void> {
  const pages: [string, string][] = [
    ['eu', '/eu'],
    ['equipes', '/equipes'],
    ['projects', '/projetos'],
    ['all-tasks', '/tarefas'],
    ['clients', '/clientes'],
    ['reports', '/relatorios'],
    ['report-hours-by-project', '/relatorios/horas-por-projeto'],
    ['report-spreadsheets', '/relatorios/planilhas'],
    ['company-api', '/empresa/api'],
    ['task-not-found', '/tasks/999999'],
    ['page-not-found', '/nao-existe'],
  ];
  for (const [state, path] of pages) {
    await walk.open(state, async () => {
      await page.goto(path);
      await expect(page.locator('main').first()).toBeVisible();
      await page.waitForTimeout(300);
    });
  }
  await walk.open('equipes-unfolded', () => openEquipesUnfolded(page));
}

/** Eu › Automações: the list, a new rule's guided form and its Adicionar ação menu. */
async function walkPersonalAutomations(walk: Walk, page: Page): Promise<void> {
  await page.goto('/eu');
  await walk.open('eu-automations', async () => {
    await page.getByRole('tab', { name: 'Automações', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Nova automação', exact: true })).toBeVisible();
  });
  const form = page.getByRole('form', { name: 'Editar automação' });
  await walk.open('eu-automation-form', async () => {
    await page.getByRole('button', { name: 'Nova automação', exact: true }).click();
    await expect(form).toBeVisible();
  });
  await walk.open('eu-automation-add-action', async () => {
    await form.getByRole('button', { name: 'Adicionar ação', exact: true }).click();
    await expect(page.getByRole('menu')).toBeVisible();
  });
  await closeLayers(page);
}

async function walkCompanySettings(walk: Walk, page: Page): Promise<void> {
  await openTheBoard(page);
  let panel: Locator | null = null;
  await walk.open('settings', async () => {
    panel = await openCompanySettings(page);
  });
  if (panel) await walkTabs(walk, page, panel, 'settings');
  await closeLayers(page);
}

/** Today as the browser counts it, the day a manual time entry lands on. */
async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

/**
 * A long-titled task in the Backlog, and one in each other column, for the menus to open on. Each
 * is Ana's, with an estimate and worked time, so cards show their time bar (one past its
 * estimate), Eu lists them and Capacidade has load to show.
 */
async function seedTasks(page: Page): Promise<number> {
  const board = await getJson<Board>(page, `/api/v1/boards/${seed.boardId}`);
  const { ana } = await people(page);
  const workedOn = await today(page);
  const task = async (title: string, estimateMinutes: number, workedSeconds: number) => {
    const made = await postTask<{ number: number }>(page, {
      boardId: seed.boardId,
      title,
      assigneeIds: [ana.id],
      estimateMinutes,
    });
    await postJson(page, `/api/v1/tasks/${made.number}/time-entries`, {
      workedOn,
      durationSeconds: workedSeconds,
      note: null,
    });
    return made;
  };
  const created = await task(LONG_TITLE, 480, 15_000);
  // First in the Backlog, so the board shows it however many cards the other specs left there.
  await moveToTopOfColumn(page, seed.boardId, 'Backlog', created.number);
  for (const stage of board.stages.filter((each) => each.name !== 'Backlog')) {
    const made = await task(`${LONG_TITLE} (${stage.name})`, 240, 16_680);
    await postJson(page, `/api/v1/tasks/${made.number}/move`, { stageId: stage.id });
  }
  return created.number;
}

/**
 * A sprint around today with Ana as its participant and a task of hers, for Capacidade (only sprint boards have
 * it).
 */
async function seedSprint(page: Page): Promise<string> {
  const { ana } = await people(page);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Sprint da varredura',
    memberIds: [ana.id],
  });
  const startsOn = await page.evaluate(() => {
    const monday = new Date();
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday.toISOString().slice(0, 10);
  });
  const endsOn = await page.evaluate((start) => {
    const end = new Date(`${start}T12:00:00`);
    end.setDate(end.getDate() + 11);
    return end.toISOString().slice(0, 10);
  }, startsOn);
  const updated = await page.request.patch(`/api/v1/boards/${board.id}`, {
    data: { isSprint: true, sprintStartsOn: startsOn, sprintEndsOn: endsOn },
  });
  expect(updated.ok()).toBe(true);
  const participants = await page.request.put(`/api/v1/boards/${board.id}/sprint-participants`, {
    data: { userIds: [ana.id] },
  });
  expect(participants.ok()).toBe(true);
  await postTask(page, {
    boardId: board.id,
    title: LONG_TITLE,
    assigneeIds: [ana.id],
    estimateMinutes: 600,
  });
  return board.id;
}

let taskNumber = 0;
let sprintBoardId = '';

// A button the small window pushed out of reach fails its step in seconds and the walk goes on;
// waiting the whole test's time on it would hide every later problem.
test.use({ actionTimeout: 5_000 });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  taskNumber = await seedTasks(page);
  sprintBoardId = await seedSprint(page);
  await page.close();
});

for (const viewport of VIEWPORTS) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`at ${size} every screen, modal and menu fits the window`, async ({ page }) => {
    // A size takes about a minute alone, several while the other suites run beside it.
    test.setTimeout(600_000);
    // A fresh folder each run, so no screenshot of an earlier run is mistaken for this one's.
    await rm(screenshotFolder(size), { recursive: true, force: true });
    await mkdir(screenshotFolder(size), { recursive: true });
    await page.setViewportSize(viewport);
    await logIn(page, seed.userA);
    const walk = new Walk(page, size);

    await walkTheBoard(walk, page, taskNumber);
    await walkCapacity(walk, page);
    await walkTheTopBar(walk, page);
    await walkNewTask(walk, page);
    await walkTheTask(walk, page, taskNumber);
    await walkPages(walk, page);
    await walkPersonalAutomations(walk, page);
    await walkCompanySettings(walk, page);

    await writeFile(
      screenshotFolder(size) + 'problems.txt',
      walk.problems.join('\n') + '\n',
      'utf8',
    );
    expect(walk.problems).toEqual([]);
  });
}
