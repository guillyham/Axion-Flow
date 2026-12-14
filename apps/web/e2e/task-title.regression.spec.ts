// Long task titles occupy one line until expanded, in the task page and board window. A double
// click on the title edits it like the pencil does (owner request 2026-12-09), only where the
// person may edit.
import { expect, test, type Locator } from '@playwright/test';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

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
  const task = await postTask<{ number: number }>(page, {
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
  await expect(heading.locator('.task-title__text')).toHaveCSS('text-overflow', 'ellipsis');
  await heading.locator('.task-title__text').click();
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
  const task = await postTask<{ number: number }>(page, {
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
  await heading.locator('.task-title__text').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await heading.locator('.task-title__text').dblclick();
  await expect(modal.getByRole('textbox', { name: 'Título da tarefa' })).toHaveCount(0);
  await expect(modal.getByText('Tarefa finalizada. Reabra para editar.')).toBeVisible();
  expect((await getJson<{ title: string }>(page, `/api/v1/tasks/${task.number}`)).title).toBe(
    title,
  );
});

test('a double click on the title edits it, and a single click still only expands it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Título para clique duplo',
  });
  await page.goto(`/tasks/${task.number}`);
  const heading = page.getByRole('heading', { level: 1, name: 'Título para clique duplo' });
  const toggle = heading.getByRole('button', { name: 'Título para clique duplo', exact: true });
  const input = page.getByRole('textbox', { name: 'Título da tarefa', exact: true });

  await heading.locator('.task-title__text').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(input).toHaveCount(0);

  await heading.locator('.task-title__text').dblclick();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Título para clique duplo');
  await input.fill('Título editado com clique duplo');
  await input.press('Enter');
  await expect
    .poll(
      async () => (await getJson<{ title: string }>(page, `/api/v1/tasks/${task.number}`)).title,
    )
    .toBe('Título editado com clique duplo');
});

// Bug 2026-12-14 (owner): the title of a delivered task could not be copied. The button that opens
// and closes the title lay over its text, so a drag started on the button and selected nothing,
// and a delivered task has no edit field to copy from instead.
test('the title of a delivered task can be selected with the mouse and copied', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const title = 'Título entregue para copiar';
  const task = await postTask<{ number: number }>(page, { boardId: seed.boardId, title });
  const board = await getJson<{ stages: { id: string; timeBehaviour: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  const done = board.stages.find((stage) => stage.timeBehaviour === 'done')!;
  await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: done.id });
  await page.goto(`/tasks/${task.number}`);
  const heading = page.getByRole('heading', { level: 1, name: title, exact: true });
  await expect(heading.getByRole('button', { name: 'Editar o título', exact: true })).toHaveCount(
    0,
  );

  // Drag across the whole text, as a person selecting it would.
  const text = heading.locator('.task-title__text');
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe(title);

  // Ctrl+C copies what is selected.
  await page.evaluate(() => {
    document.addEventListener('copy', () => {
      (window as unknown as { copied: string }).copied = document.getSelection()?.toString() ?? '';
    });
  });
  await page.keyboard.press('ControlOrMeta+c');
  expect(await page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe(title);
});
