// Four touches to the task screen (owner requests 2026-12-09, from screenshots):
// 1. Each tag chip in the summary has a small × at its top right that takes the tag off in one
//    click, through the same tag save as the picker (one `task.tags_set` in the history).
// 2. The line under the title ("#n, criada por … em …") is readable: WCAG AA in both themes.
// 3. The title's pencil sits just after the title text, and after the end of its last line when
//    the title wraps, instead of at the header's far right.
// 4. "Salvo …" sits in the tab row, at its right, just left of the description's pencil.
// Checked in the task tab, the task window and the mini window, wide and narrow, so nothing
// overlaps or gets cut. Screenshots in light and dark go to e2e/screenshots/task-header-tweaks/,
// for the side-by-side check with the Fluxo prototype.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '../src/theme/contrast.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Box = { x: number; y: number; width: number; height: number };
type LogEntry = { type: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-header-tweaks/${name}.png`, import.meta.url));

const tabScreen = (page: Page) => page.getByRole('main').locator('.task-screen');
const summaryOf = (screen: Locator) => screen.getByRole('region', { name: 'Resumo da tarefa' });

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not on screen');
  return box;
}

async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

async function taskWithTags(page: Page, title: string, tagNames: string[]): Promise<number> {
  const { number } = await postTask<{ number: number }>(page, { boardId: seed.boardId, title });
  const tagIds: string[] = [];
  for (const name of tagNames) {
    tagIds.push((await postJson<{ id: string }>(page, '/api/v1/tags', { name })).id);
  }
  const saved = await page.request.put(`/api/v1/tasks/${number}/tags`, { data: { tagIds } });
  expect(saved.ok()).toBe(true);
  return number;
}

async function tagNamesOn(page: Page, number: number): Promise<string[]> {
  const task = await getJson<{ tags: { name: string }[] }>(page, `/api/v1/tasks/${number}`);
  return task.tags.map((tag) => tag.name);
}

async function tagEventsOn(page: Page, number: number): Promise<number> {
  const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${number}/log?limit=100`);
  return log.items.filter((entry) => entry.type === 'task.tags_set').length;
}

/** The computed text colour of the meta line and the screen's backdrop under it, as #rrggbb. */
async function metaColours(screen: Locator): Promise<{ fg: string; bg: string }> {
  return screen.locator('.task-screen__meta').evaluate((meta) => {
    const hex = (value: string) => {
      const [r, g, b] = value.match(/[\d.]+/g)!.map(Number);
      return '#' + [r, g, b].map((n) => Math.round(n!).toString(16).padStart(2, '0')).join('');
    };
    let under: Element | null = meta;
    let background = 'rgba(0, 0, 0, 0)';
    while (under && /rgba\(.*, 0\)$/.test(background)) {
      background = getComputedStyle(under).backgroundColor;
      under = under.parentElement;
    }
    return { fg: hex(getComputedStyle(meta).color), bg: hex(background) };
  });
}

/** The tab row's parts that show: none overlaps another, and all sit inside the row. */
async function expectTabRowFits(screen: Locator): Promise<void> {
  const row = screen.locator('.task-parts-row');
  const rowBox = await boxOf(row);
  const boxes = await row.evaluate((element) =>
    [...element.querySelectorAll('[role="tab"], .task-screen__saved, .task-description__edit')]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0)
      .map(({ x, y, width, height }) => ({ x, y, width, height })),
  );
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(rowBox.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  }
  for (const [index, box] of boxes.entries()) {
    for (const other of boxes.slice(index + 1)) {
      const apart =
        box.x + box.width <= other.x + 1 ||
        other.x + other.width <= box.x + 1 ||
        box.y + box.height <= other.y + 1 ||
        other.y + other.height <= box.y + 1;
      expect(apart, `${JSON.stringify(box)} overlaps ${JSON.stringify(other)}`).toBe(true);
    }
  }
}

/** "Salvo …" in the tab row, just left of Editar, and no longer under the title. */
async function expectSavedInTabRow(screen: Locator): Promise<void> {
  const row = screen.locator('.task-parts-row');
  const saved = row.locator('.task-screen__saved');
  await expect(saved).toHaveText(/^Salvo /);
  await expect(screen.locator('.task-screen__meta .task-screen__saved')).toHaveCount(0);
  const savedBox = await boxOf(saved);
  const editBox = await boxOf(row.getByRole('button', { name: 'Editar', exact: true }));
  expect(savedBox.x + savedBox.width).toBeLessThanOrEqual(editBox.x);
  expect(editBox.x - (savedBox.x + savedBox.width)).toBeLessThan(24);
  // On one line with Editar.
  expect(
    Math.abs(savedBox.y + savedBox.height / 2 - (editBox.y + editBox.height / 2)),
  ).toBeLessThan(4);
}

/** The title's pencil just after the end of the title's (last) line. */
async function expectPencilAfterTitle(screen: Locator): Promise<void> {
  const heading = screen.locator('h1.task-title');
  const pencil = heading.getByRole('button', { name: 'Editar o título' });
  const pencilBox = await boxOf(pencil);
  const textEnd = await heading.locator('.task-title__text').evaluate((text) => {
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    const last = lines.reduce((lowest, line) => (line.bottom > lowest.bottom ? line : lowest));
    return { right: last.right, middle: (last.top + last.bottom) / 2 };
  });
  expect(pencilBox.x).toBeGreaterThanOrEqual(textEnd.right - 1);
  expect(pencilBox.x - textEnd.right).toBeLessThan(16);
  expect(Math.abs(pencilBox.y + pencilBox.height / 2 - textEnd.middle)).toBeLessThan(6);
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: dark theme, no task tabs.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await page.close();
});

test('the × on a tag takes it off in one click, as the picker does, and the + stays', async ({
  page,
}) => {
  const stamp = Date.now();
  const imported = `Importada ${stamp}`;
  const person = `Bruno Teixeira ${stamp}`;
  // The chips come in name order: the person's tag first.
  const number = await taskWithTags(page, 'Etiquetas com ×', [imported, person]);
  const eventsBefore = await tagEventsOn(page, number);

  await page.goto(`/tasks/${number}`);
  const summary = summaryOf(tabScreen(page));
  const chips = summary.getByRole('list', { name: 'Tags da tarefa' }).getByRole('listitem');
  await expect(chips).toHaveText([person, imported]);
  const remove = summary.getByRole('button', { name: `Remover a etiqueta ${person}` });
  await expect(remove).toHaveAttribute('title', `Remover a etiqueta ${person}`);
  // Big enough to hit (WCAG 2.5.8: 24 × 24), at the chip's top right.
  const target = await remove.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const hit = getComputedStyle(button, '::before');
    return {
      width: Math.max(box.width, Number.parseFloat(hit.width) || 0),
      height: Math.max(box.height, Number.parseFloat(hit.height) || 0),
    };
  });
  expect(target.width).toBeGreaterThanOrEqual(24);
  expect(target.height).toBeGreaterThanOrEqual(24);
  const chipBox = await boxOf(chips.first());
  const removeBox = await boxOf(remove);
  expect(removeBox.x + removeBox.width / 2).toBeGreaterThan(chipBox.x + chipBox.width - 8);
  expect(removeBox.y + removeBox.height / 2).toBeLessThan(chipBox.y + 4);

  await remove.click();

  await expect(chips).toHaveText([imported]);
  await expect.poll(() => tagNamesOn(page, number)).toEqual([imported]);
  await expect.poll(() => tagEventsOn(page, number)).toBe(eventsBefore + 1);
  // The focus goes on to the next ×; Enter there takes that tag off too, and the focus lands on +.
  const next = summary.getByRole('button', { name: `Remover a etiqueta ${imported}` });
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(chips).toHaveCount(0);
  await expect.poll(() => tagNamesOn(page, number)).toEqual([]);
  await expect(summary.getByRole('button', { name: 'Adicionar tag' })).toBeFocused();
});

test('the line under the title reaches WCAG AA in both themes', async ({ page }) => {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Contraste da linha de criação',
  });
  const ratios: string[] = [];
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    const screen = tabScreen(page);
    await expect(screen.locator('.task-screen__meta')).toContainText(`#${number}, criada`);
    const { fg, bg } = await metaColours(screen);
    const ratio = contrastRatio(fg, bg);
    ratios.push(`${theme}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1`);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  test.info().annotations.push({ type: 'contrast', description: ratios.join('; ') });
});

test('the title pencil follows the title; Salvo is in the tab row: tab, window, mini window', async ({
  page,
}) => {
  const short = 'Título curto';
  const long = 'Integração com o sistema de agendamento de consultas '.repeat(4).trim();
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: short,
  });

  // The task tab: a short title, then a long one opened in full, wrapping over several lines.
  await page.goto(`/tasks/${number}`);
  const tab = tabScreen(page);
  await expectPencilAfterTitle(tab);
  await expectSavedInTabRow(tab);
  await expectTabRowFits(tab);
  await page.request.patch(`/api/v1/tasks/${number}`, { data: { title: long } });
  await page.reload();
  const toggle = tab.getByRole('button', { name: long, exact: true });
  // A click on the text opens and closes it; the text lies over the button (TaskTitle.tsx).
  const titleText = tab.locator('h1.task-title .task-title__text');
  await titleText.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expectPencilAfterTitle(tab);
  // Collapsed to one line with "…", the pencil stays on screen at the line's end.
  await titleText.click();
  const pencil = tab.getByRole('button', { name: 'Editar o título' });
  await expect(pencil).toBeInViewport();
  const headingBox = await boxOf(tab.locator('h1.task-title'));
  expect((await boxOf(pencil)).x + 24).toBeLessThanOrEqual(headingBox.x + headingBox.width + 1);

  // The task window over the board.
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expectSavedInTabRow(window);
  await expectTabRowFits(window);

  // The mini window: narrow, one column.
  await window.getByRole('button', { name: 'Mover para mini janela' }).click();
  const mini = page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });
  await expect(mini).toBeVisible();
  await expectSavedInTabRow(mini);
  await expectTabRowFits(mini);
  await expect(mini.getByRole('button', { name: 'Editar o título' })).toBeInViewport();
});

test('on a narrow window the tab row keeps every part whole', async ({ page }) => {
  const number = await taskWithTags(page, 'Janela estreita', [`Estreita ${Date.now()}`]);
  for (const width of [900, 600, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/tasks/${number}`);
    const screen = tabScreen(page);
    await expect(screen.locator('.task-screen__saved')).toBeVisible();
    await expectTabRowFits(screen);
    await expect(screen.getByRole('button', { name: 'Editar', exact: true })).toBeInViewport();
    await expect(screen.getByRole('button', { name: 'Editar o título' })).toBeInViewport();
  }
});

test('the header and the tags in light and dark, for the side-by-side check', async ({ page }) => {
  const number = await taskWithTags(page, 'Implementar melhorias nas dashboards - Parte 15', [
    `Importada ${Date.now()}`,
    `Carla Mendes ${Date.now()}`,
  ]);
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/tasks/${number}`);
    const screen = tabScreen(page);
    await expect(screen.locator('.task-parts-row .task-screen__saved')).toBeVisible();
    await screen.locator('.task-screen__top').screenshot({ path: screenshot(`header-${theme}`) });
    await summaryOf(screen).screenshot({ path: screenshot(`summary-${theme}`) });
    await page.screenshot({ path: screenshot(`task-tab-${theme}`) });

    await page.goto(`/boards/${seed.boardId}?task=${number}`);
    const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
    await window.getByRole('button', { name: 'Mover para mini janela' }).click();
    const mini = page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });
    await expect(mini).toBeVisible();
    await mini.screenshot({ path: screenshot(`mini-window-${theme}`) });
    await mini.getByRole('button', { name: 'Fechar a janela' }).click();

    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`/tasks/${number}`);
    await expect(tabScreen(page).locator('.task-screen__saved')).toBeVisible();
    await page.screenshot({ path: screenshot(`narrow-${theme}`) });
  }
});
