// Live changes land quietly (user's request, 2026-11-29): when someone else edits the task you have
// open, the screen takes in the change in the background. It is never torn down and drawn again, so
// what you are typing, where your cursor is and the tab you are on all stay as they were. Runrun.it
// reloads the whole task instead, and loses all of that. Each test marks the task screen's element:
// a screen drawn again would be a new element without the mark.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { logIn, people, postJson, seed } from './support/session.js';

type Task = { number: number; title: string };

const MARK = 'still-the-same-screen';

async function patchJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.patch(path, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

/** Márcio (userB) with the task open in a browser of his own, listening for changes. */
async function marcioOnTask(browser: Browser, task: Task) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');
  await screen.evaluate((element, mark) => element.setAttribute('data-test-mark', mark), MARK);
  return { page, screen, close: () => context.close() };
}

async function taskForMarcio(page: Page, title: string): Promise<Task> {
  const { marcio } = await people(page);
  return postJson<Task>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title,
    assigneeIds: [marcio.id],
  });
}

test('a description being written survives someone else editing the same task', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const task = await taskForMarcio(page, 'Silencioso: descrição em edição');
  const marcio = await marcioOnTask(browser, task);
  await marcio.screen.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = marcio.screen.locator('[contenteditable="true"]');
  await editor.click();
  await marcio.page.keyboard.type('Rascunho que ainda não foi salvo');

  await patchJson(page, `/api/v1/tasks/${task.number}`, { title: 'Silencioso: novo título' });
  // Description locking refuses a competing save without disturbing the current editor.
  const competingSave = await page.request.patch(`/api/v1/tasks/${task.number}`, {
    data: { description: '<p>Texto escrito pela Ana</p>' },
  });
  expect(competingSave.status()).toBe(409);
  expect((await competingSave.json()).error.code).toBe('task_editing');

  await expect(
    marcio.screen.getByRole('heading', { name: 'Silencioso: novo título' }),
  ).toBeVisible();
  await expect(editor).toHaveText('Rascunho que ainda não foi salvo');
  await expect(editor).toBeFocused();
  await expect(marcio.screen).toHaveAttribute('data-test-mark', MARK);
  await marcio.close();
});

test('a comment being written survives someone else commenting on the same task', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const task = await taskForMarcio(page, 'Silencioso: comentário em edição');
  const marcio = await marcioOnTask(browser, task);
  await marcio.screen.getByRole('tab', { name: /^Comentários/ }).click();
  const box = marcio.screen.getByRole('textbox', { name: 'Escrever um comentário' });
  await box.click();
  await marcio.page.keyboard.type('Comentário pela metade');

  await postJson(page, `/api/v1/tasks/${task.number}/comments`, { body: 'A Ana comentou antes' });

  await expect(marcio.screen.getByText('A Ana comentou antes')).toBeVisible();
  await expect(box).toHaveValue('Comentário pela metade');
  await expect(box).toBeFocused();
  await expect(marcio.screen.getByRole('tab', { name: /^Comentários/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(marcio.screen).toHaveAttribute('data-test-mark', MARK);
  await marcio.close();
});
