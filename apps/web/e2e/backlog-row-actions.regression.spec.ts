// A Backlog row's hover buttons (drag, Abrir em janela, ⋯) sit in the row's own top-right corner
// (owner, 2026-12-10). They were placed at the right edge of the row's text block, which ends
// where the assignees, ⊕ and ▶ begin, so they floated in the middle of the row beside the title.
// The row is tall enough that they clear the assignees, ⊕ and ▶, which sit along its bottom.
// It also shoots a hovered row in e2e/screenshots/backlog-row-actions/.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

type Board = { id: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/backlog-row-actions/${name}.png`, import.meta.url));

/** Pixels of slack for the row's padding and the buttons' own rounding. */
const CORNER_SLACK = 14;

test('a Backlog row’s ⋯ sits in the row’s top-right corner, clear of its title and controls', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Cantos' });
  const task = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title: 'Implementar melhorias nas dashboards do cliente - Parte 15',
    assigneeIds: [ana.id],
  });
  await page.goto(`/boards/${board.id}`);
  const row = page.locator('.row').filter({ hasText: `#${task.number}` });
  await row.hover();
  const menu = row.getByRole('button', { name: `Ações da tarefa ${task.number}` });
  await expect(menu).toBeVisible();

  const rowBox = (await row.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  const titleBox = (await row.locator('.row__title').boundingBox())!;
  expect(rowBox.x + rowBox.width - (menuBox.x + menuBox.width)).toBeLessThan(CORNER_SLACK);
  expect(menuBox.y - rowBox.y).toBeLessThan(CORNER_SLACK);
  expect(menuBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
  const actionsBox = (await row.locator('.row__actions').boundingBox())!;
  // An assigned task shows its assignees and ▶; ⊕ is only there while nobody is assigned.
  const controls = row.locator('.avatars, .row-button');
  await expect(controls).toHaveCount(2);
  for (const control of await controls.all()) {
    const controlBox = (await control.boundingBox())!;
    expect(controlBox.y).toBeGreaterThanOrEqual(actionsBox.y + actionsBox.height);
  }
  // On the ⋯ itself, so the title's own hint (the whole title) stays closed for the picture.
  await menu.hover();
  await page.screenshot({ path: screenshot('hovered-row'), clip: rowBox });
});
