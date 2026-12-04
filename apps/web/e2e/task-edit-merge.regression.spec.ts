// Exclusive description editing, with independent field merges and safe handoff after saving.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

const original = '<p>Unchanged introduction</p><p>original-value</p><p>Unchanged footer</p>';
/**
 * Another open page learns that someone started editing at its next check, every 10 seconds
 * while nobody else edits (DESCRIPTION_EDITOR_CHECK_MS in useDescriptionEdit.ts).
 */
const EDITOR_HINT_TIMEOUT_MS = 15_000;
const editor = (page: Page) =>
  page
    .getByRole('main')
    .locator('.task-description')
    .getByRole('textbox', { name: 'Descrição da tarefa' });

async function changePassage(page: Page, replacement: string) {
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
  await expect(editor(page)).toBeFocused();
  await editor(page).locator('p').filter({ hasText: 'original-value' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.insertText(replacement);
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
}

async function holdSave(page: Page, number: number) {
  let release!: () => void;
  let arrived!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  let held = false;
  await page.route(`**/api/v1/tasks/${number}`, async (route) => {
    if (!held && route.request().method() === 'PATCH') {
      held = true;
      arrived();
      await waiting;
    }
    await route.continue();
  });
  return { requested, release };
}

test('two people editing independent task fields merge automatically', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Merge independent fields',
    description: original,
  });
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  let held: Awaited<ReturnType<typeof holdSave>> | undefined;
  try {
    const second = await other.newPage();
    await logIn(second, seed.userB);
    await page.goto(`/tasks/${task.number}`);
    await second.goto(`/tasks/${task.number}`);
    held = await holdSave(page, task.number);
    const statuses: number[] = [];
    page.on('response', (response) => {
      if (
        response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === `/api/v1/tasks/${task.number}`
      )
        statuses.push(response.status());
    });
    await changePassage(page, 'draft-value');
    await held.requested;
    await second.getByRole('button', { name: 'Urgente', exact: true }).click();
    await expect(second.getByRole('button', { name: 'Urgente', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect
      .poll(
        async () =>
          (await getJson<{ isUrgent: boolean }>(second, `/api/v1/tasks/${task.number}`)).isUrgent,
      )
      .toBe(true);
    held.release();
    await expect
      .poll(
        async () =>
          (await getJson<{ description: string }>(page, `/api/v1/tasks/${task.number}`))
            .description,
      )
      .toContain('draft-value');
    expect(statuses).toContain(409);
    await expect.poll(() => statuses).toContain(200);
    const saved = await getJson<{ description: string; isUrgent: boolean }>(
      page,
      `/api/v1/tasks/${task.number}`,
    );
    expect(saved.isUrgent).toBe(true);
    expect(saved.description).toContain('Unchanged introduction');
    await expect(page.locator('.task-edit-conflict')).toHaveCount(0);
  } finally {
    held?.release();
    await other.close();
  }
});

test('another user cannot edit until Concluir has saved and released the description', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'One editor at a time',
    description: original,
  });
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  let held: Awaited<ReturnType<typeof holdSave>> | undefined;
  try {
    const second = await other.newPage();
    await logIn(second, seed.userB);
    await page.goto(`/tasks/${task.number}`);
    await second.goto(`/tasks/${task.number}`);
    await page.getByRole('button', { name: 'Editar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Concluir', exact: true })).toBeVisible();
    const blocked = second.getByRole('button', { name: 'Editar', exact: true });
    await expect(blocked).toBeDisabled({ timeout: EDITOR_HINT_TIMEOUT_MS });
    const editingMessage = second.locator('.task-description__editing');
    await expect(editingMessage).toBeVisible();
    const messageBox = (await editingMessage.boundingBox())!;
    const pencilBox = (await blocked.boundingBox())!;
    expect(pencilBox.x - (messageBox.x + messageBox.width)).toBeGreaterThanOrEqual(0);
    expect(pencilBox.x - (messageBox.x + messageBox.width)).toBeLessThanOrEqual(16);
    await expect(second.locator('.task-description__editing')).toContainText(
      'Tarefa está sendo editada por Ana Admin',
    );
    await second.screenshot({ path: 'e2e/screenshots/description-edit-blocked.png' });
    const refused = await second.request.patch(`/api/v1/tasks/${task.number}`, {
      data: { description: 'Not allowed to overwrite' },
    });
    expect(refused.status()).toBe(409);
    held = await holdSave(page, task.number);
    await editor(page).locator('p').filter({ hasText: 'original-value' }).click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await page.keyboard.insertText('Saved before unlock');
    await page.getByRole('button', { name: 'Concluir', exact: true }).click();
    await held.requested;
    await expect(blocked).toBeDisabled();
    held.release();
    await expect(blocked).toBeEnabled();
    await expect(second.locator('.task-description__editing')).toHaveCount(0);
    await blocked.click();
    await expect(editor(second)).toContainText('Saved before unlock');
    await second.getByRole('button', { name: 'Concluir', exact: true }).click();
  } finally {
    held?.release();
    await other.close();
  }
});

test('closing the editing tab releases its lock for the other user', async ({ page, browser }) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Release on close',
    description: original,
  });
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const second = await other.newPage();
    await logIn(second, seed.userB);
    await page.goto(`/tasks/${task.number}`);
    await second.goto(`/tasks/${task.number}`);
    await page.getByRole('button', { name: 'Editar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Concluir', exact: true })).toBeVisible();
    const blocked = second.getByRole('button', { name: 'Editar', exact: true });
    await expect(blocked).toBeDisabled({ timeout: EDITOR_HINT_TIMEOUT_MS });
    await page.close();
    await expect(blocked).toBeEnabled();
    await blocked.click();
    await expect(second.getByRole('button', { name: 'Concluir', exact: true })).toBeVisible();
    await second.getByRole('button', { name: 'Concluir', exact: true }).click();
  } finally {
    await other.close();
  }
});
