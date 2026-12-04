// Both log presentations expand aligned history inline; tree lanes follow the taller rows.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, seed } from './support/session.js';
import { setTheme } from './support/prototype-task.js';

test('description log entries expand aligned before/after lines in Lista and Árvore', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Description history e2e',
  });
  const before = '<p>Unchanged introduction</p><p>Use the old endpoint.</p><p>Unchanged footer</p>';
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Description history',
    description: before,
  });
  const changed = await page.request.patch(`/api/v1/tasks/${task.number}`, {
    data: {
      description: before
        .replace('old', 'new')
        .replace('<p>Unchanged footer', '<p>Added detail</p><p>Unchanged footer'),
    },
  });
  expect(changed.ok()).toBe(true);
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Registro/ }).click();
  for (const view of ['Lista', 'Árvore']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    const toggle = page.getByRole('button', { name: 'Expandir alteração da descrição' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    const detail = page.getByRole('region', { name: 'Alteração da descrição' });
    await expect(detail).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(detail.getByRole('columnheader', { name: 'Antes' })).toBeVisible();
    await expect(detail.getByRole('columnheader', { name: 'Depois' })).toBeVisible();
    await expect(detail).not.toContainText('Unchanged');
    await expect(detail.locator('del')).toHaveText('old');
    await expect(detail.locator('ins')).toContainText(['new', 'Added detail']);
    const added = detail.getByRole('row').filter({ hasText: 'Added detail' });
    await expect(added.locator('[data-side="before"]')).toHaveAttribute('data-empty', 'true');
    const changed = detail.getByRole('row').filter({ hasText: 'Use the old endpoint.' });
    const left = await changed.locator('[data-side="before"]').boundingBox();
    const right = await changed.locator('[data-side="after"]').boundingBox();
    expect(left!.y).toBe(right!.y);
    expect(left!.height).toBe(right!.height);
    if (view === 'Árvore') {
      const treeRows = page.locator('.task-tree__row');
      await expect
        .poll(async () => {
          const rows = await treeRows.evaluateAll((items) =>
            items.map((item) => item.getBoundingClientRect().top),
          );
          const graph = await page.locator('.task-tree__graph').boundingBox();
          const dots = await page
            .locator('.task-tree__dot')
            .evaluateAll((items) => items.map((item) => Number(item.getAttribute('cy'))));
          return rows.every((top, index) => Math.abs(top + 20 - (graph!.y + dots[index]!)) < 2);
        })
        .toBe(true);
      for (const theme of ['dark', 'light'] as const) {
        await setTheme(page, theme);
        await page.reload();
        await page.getByRole('tab', { name: /^Registro/ }).click();
        await page.getByRole('button', { name: 'Árvore', exact: true }).click();
        await page.getByRole('button', { name: 'Expandir alteração da descrição' }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.locator('.task-tree').screenshot({
          path: fileURLToPath(
            new URL(`./screenshots/description-history-${theme}.png`, import.meta.url),
          ),
        });
      }
    }
    const context = detail.getByRole('button', { name: /1 linha sem alterações/ }).first();
    await context.click();
    await expect(detail).toContainText('Unchanged introduction');
    await page.getByRole('button', { name: 'Recolher alteração da descrição' }).click();
    await expect(detail).toHaveCount(0);
  }
});

// Owner, 2026-12-03: writing a new task's description in several sittings made one Registro entry
// per sitting. The creator's first writing now folds into "criou a tarefa".
test('the creator writing a new description in several saves shows as one "criou a tarefa"', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Written in sittings',
  });
  for (const text of ['Primeira parte', 'Primeira parte e segunda', 'Texto completo da tarefa']) {
    const saved = await page.request.patch(`/api/v1/tasks/${task.number}`, {
      data: { description: `<p>${text}</p>` },
    });
    expect(saved.ok()).toBe(true);
  }

  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Registro/ }).click();
  for (const view of ['Lista', 'Árvore']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.getByText('escreveu a descrição em 3 etapas')).toBeVisible();
    const toggle = page.getByRole('button', { name: 'Expandir alteração da descrição' });
    await expect(toggle).toHaveCount(1);
    await toggle.click();
    const detail = page.getByRole('region', { name: 'Alteração da descrição' });
    await expect(detail.locator('ins')).toContainText('Texto completo da tarefa');
    await page.getByRole('button', { name: 'Recolher alteração da descrição' }).click();
  }
});
