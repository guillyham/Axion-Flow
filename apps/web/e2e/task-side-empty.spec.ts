// The task screen's details column when fields are empty: no type, no due day, nobody assigned, no
// tags, no followers. Every task has a project (docs/features.md "Projeto obrigatório"), so the
// empty task has the seed's. Empty values read as calm placeholders where the filled ones sit
// ("Sem tipo", a calendar for Início and Entrega), and every action stays reachable by keyboard.
// Screenshots of the empty and the filled state, tab and window, dark and light, at 1440×900, in
// e2e/screenshots/empty-states/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { prototypeLikeTask, setTheme } from './support/prototype-task.js';
import { getJson, logIn, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/empty-states/${name}.png`, import.meta.url));

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  expect(found, 'element on screen').not.toBeNull();
  return found!;
}

async function createEmptyTask(page: Page): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Tarefa sem tipo, sem entrega, sem ninguém',
  });
  return task.number;
}

/** The task's details column, in its tab or in the window over the board. */
async function openDetails(page: Page, number: number, place: 'tab' | 'win'): Promise<Locator> {
  if (place === 'tab') await page.goto(`/tasks/${number}`);
  else await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
  await expect(summary).toBeVisible();
  return summary;
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await context.close();
});

test('empty and filled details, tab and window, dark and light, for the side-by-side check', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await logIn(page, seed.userA);
  const empty = await createEmptyTask(page);
  const filled = await prototypeLikeTask(page, browser);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    for (const place of ['tab', 'win'] as const) {
      await openDetails(page, empty, place);
      await shoot(page, `empty-${place}-${theme}`);
      await openDetails(page, filled, place);
      await shoot(page, `filled-${place}-${theme}`);
    }
  }
});

test('the empty values sit on the same lines as the filled ones', async ({ page }) => {
  await logIn(page, seed.userA);
  const summary = await openDetails(page, await createEmptyTask(page), 'tab');

  // The project, "Sem tipo" and Tags' lone + start at the same left edge, under each other.
  const project = await box(
    summary.getByRole('group', { name: 'Projeto' }).locator('.task-summary__project'),
  );
  const type = await box(summary.getByRole('group', { name: 'Tipo' }).getByText('Sem tipo'));
  const tagAdd = await box(summary.getByRole('button', { name: 'Adicionar tag' }));
  expect(project.y + project.height).toBeLessThanOrEqual(type.y);
  expect(Math.abs(project.x - type.x)).toBeLessThan(1);
  expect(Math.abs(tagAdd.x - type.x)).toBeLessThan(1);

  // Início then Entrega share a line (owner, 2026-12-03: start before due); Seguidores has its own
  // line below Alocados.
  const due = await box(summary.getByRole('button', { name: /^Entrega desejada:/ }));
  const start = await box(summary.getByRole('button', { name: /^Início desejado:/ }));
  expect(Math.abs(due.y + due.height / 2 - (start.y + start.height / 2))).toBeLessThan(2);
  expect(start.x).toBeLessThan(due.x);
  const nobody = await box(summary.getByText('Ninguém alocado.'));
  const followerAdd = await box(summary.getByRole('button', { name: 'Adicionar seguidor' }));
  expect(nobody.y + nobody.height).toBeLessThanOrEqual(followerAdd.y);
});

test('an empty due day shows a calendar icon and is set from there by keyboard', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createEmptyTask(page);
  const summary = await openDetails(page, number, 'tab');

  const due = summary.getByRole('button', { name: 'Entrega desejada: sem data. Definir' });
  // Owner, 2026-12-03: a calendar icon instead of "Sem entrega" / "Sem início".
  await expect(due).toHaveText('');
  await expect(due.locator('.day-chip__calendar')).toBeVisible();
  const start = summary.getByRole('button', { name: 'Início desejado: sem data. Definir' });
  await expect(start).toHaveText('');
  await expect(start.locator('.day-chip__calendar')).toBeVisible();
  await expect(summary.getByRole('group', { name: 'Projeto' })).toContainText(seed.project.name);

  await due.focus();
  await page.keyboard.press('Enter');
  const picker = summary.getByRole('dialog', { name: 'Escolher a entrega desejada' });
  await expect(picker).toBeVisible();
  // The first day of this month, picked with the keyboard.
  const first = new Date();
  first.setDate(1);
  const dayName = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(first);
  await picker.getByRole('button', { name: dayName, exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(
    summary.getByRole('button', { name: /^Entrega desejada: 01\/.*\. Trocar$/ }),
  ).toBeFocused();

  await expect
    .poll(
      async () =>
        (await getJson<{ desiredDueAt: string | null }>(page, `/api/v1/tasks/${number}`))
          .desiredDueAt,
    )
    .not.toBeNull();
});
