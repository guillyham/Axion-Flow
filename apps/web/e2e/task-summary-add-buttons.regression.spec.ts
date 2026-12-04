// Regression (coordinator's walk 2026-11-29): in the task summary, Alocados and Seguidores share a
// line, half each. "Ninguém alocado." never wraps, so on a 1440 px window it filled Alocados' half
// and pushed its + (Alocar pessoas) out, under the Seguidores label next to it. The + must stay
// inside Alocados' own cell. Alocados and Seguidores now each have their own line.
import { expect, test, type Locator } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

async function rightEdge(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not on screen');
  return box.x + box.width;
}

test('Alocados keeps its + inside its own cell of the summary line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Ninguém alocado ainda e2e',
  });

  await page.goto(`/tasks/${task.number}`);
  const summary = page.getByRole('region', { name: 'Resumo da tarefa' });
  const assigneesRow = summary.getByRole('group', { name: 'Alocados' });
  const addButton = assigneesRow.getByRole('button', { name: 'Alocar pessoas' });
  await expect(assigneesRow.getByText('Ninguém alocado.')).toBeVisible();

  expect(await rightEdge(addButton)).toBeLessThanOrEqual(await rightEdge(assigneesRow));
});

// Moving Seguidores below Alocados left its right-aligned checklist behind the details edge.
for (const width of [1440, 1024]) {
  for (const surface of ['tab', 'window'] as const) {
    test(`Seguidores picker stays inside the details column (${surface}, ${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await logIn(page, seed.userA);
      const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
        boardId: seed.boardId,
        title: `Seguidores sem corte ${surface} ${width}`,
      });
      await page.goto(`/tasks/${task.number}`);
      if (surface === 'window') {
        await page.getByRole('button', { name: /^Ações da tarefa/ }).click();
        await page.getByRole('menuitem', { name: 'Abrir em janela', exact: true }).click();
      }
      const screen =
        surface === 'window'
          ? page.getByRole('dialog', { name: `Tarefa ${task.number}`, exact: true })
          : page.getByRole('main');
      const summary = screen.getByRole('region', { name: 'Resumo da tarefa' });
      const row = summary.getByRole('group', { name: 'Seguidores', exact: true });
      const button = row.getByRole('button', { name: 'Adicionar seguidor', exact: true });
      await button.click();
      const menu = screen.getByRole('dialog', { name: 'Seguidores', exact: true });
      await expect(menu.getByRole('textbox', { name: 'Buscar pessoa', exact: true })).toBeFocused();
      const bounds = (await row.boundingBox())!;
      const panel = (await menu.boundingBox())!;
      expect(panel.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(panel.x + panel.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      await page.screenshot({ path: `e2e/screenshots/followers-picker-${surface}-${width}.png` });
      await menu.getByRole('checkbox', { name: seed.userB.name, exact: true }).check();
      await expect(row.getByRole('list', { name: 'Seguidores da tarefa' })).toContainText(
        seed.userB.name,
      );
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();
      if (surface === 'window') await expect(screen).toBeVisible();
    });
  }
}
