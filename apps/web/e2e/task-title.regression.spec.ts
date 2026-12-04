// Long task titles occupy one line until expanded, in the task page and board window.
import { expect, test, type Locator } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

async function titleLayout(title: Locator) {
  return title.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }));
}

test('long task titles collapse to one line, expand on click and retain editing', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const title = '[REVISÃO] API para redefinição de senha '.repeat(12).trim();
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title,
  });
  await page.goto(`/tasks/${task.number}`);
  const heading = page.getByRole('heading', { level: 1, name: title, exact: true });
  await expect(heading).toBeVisible();
  const initial = await titleLayout(heading);
  expect(initial.height).toBeLessThanOrEqual(initial.lineHeight + 1);
  const toggle = heading.getByRole('button', { name: title, exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveCSS('text-overflow', 'ellipsis');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await titleLayout(heading)).height).toBeGreaterThan(initial.lineHeight * 2);
  await page.screenshot({ path: 'e2e/screenshots/task-title-expanded.png' });
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect((await titleLayout(heading)).height).toBeLessThanOrEqual(initial.lineHeight + 1);
  await page.screenshot({ path: 'e2e/screenshots/task-title-collapsed.png' });
  await heading.getByRole('button', { name: 'Editar o título', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Título da tarefa', exact: true });
  await expect(input).toHaveValue(title);
  await input.fill('Título atualizado');
  await input.press('Enter');
  await expect
    .poll(
      async () => (await getJson<{ title: string }>(page, `/api/v1/tasks/${task.number}`)).title,
    )
    .toBe('Título atualizado');
  await page.goto(`/boards/${seed.boardId}?task=${task.number}`);
  await expect(
    page
      .getByRole('dialog', { name: `Tarefa ${task.number}`, exact: true })
      .getByRole('heading', { name: 'Título atualizado', exact: true }),
  ).toBeVisible();
});

test('finished tasks reveal long titles without granting edit access, including in the board window', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const title = '[REVISÃO] Título de uma tarefa finalizada '.repeat(10).trim();
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title,
  });
  const board = await getJson<{ stages: { id: string; timeBehaviour: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  const done = board.stages.find((stage) => stage.timeBehaviour === 'done')!;
  await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: done.id });
  await page.goto(`/boards/${seed.boardId}?task=${task.number}`);
  const modal = page.getByRole('dialog', { name: `Tarefa ${task.number}`, exact: true });
  const heading = modal.getByRole('heading', { level: 1, name: title, exact: true });
  await expect(heading).toBeVisible();
  const initial = await titleLayout(heading);
  expect(initial.height).toBeLessThanOrEqual(initial.lineHeight + 1);
  await expect(heading.getByRole('button', { name: 'Editar o título', exact: true })).toHaveCount(
    0,
  );
  const toggle = heading.getByRole('button', { name: title, exact: true });
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await titleLayout(heading)).height).toBeGreaterThan(initial.lineHeight * 2);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect((await getJson<{ title: string }>(page, `/api/v1/tasks/${task.number}`)).title).toBe(
    title,
  );
});
