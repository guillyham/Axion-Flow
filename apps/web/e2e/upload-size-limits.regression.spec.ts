// Type-specific limits refuse files before sending bytes from every task upload surface.
import { expect, test, type Locator } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

async function pasteLargeImage(target: Locator) {
  await target.evaluate((element) => {
    const file = new File(['fixture'], 'large.png', { type: 'image/png' });
    Object.defineProperty(file, 'size', { value: 11 * 1024 * 1024 });
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { items: [], files: [file], getData: () => '' },
    });
    element.dispatchEvent(event);
  });
}

test('task attachments, comments and pasted description images show their actual limit without uploading', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Upload limits',
  });
  await page.goto(`/tasks/${task.number}`);
  let uploads = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/attachments'))
      uploads++;
  });
  await page.getByRole('tab', { name: /^Anexos/ }).click();
  await page.getByLabel('Arquivos para a tarefa', { exact: true }).setInputFiles({
    name: 'large.csv',
    mimeType: 'text/csv',
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole('alert')).toContainText('limite de 5 MB');
  expect(uploads).toBe(0);
  await page.getByRole('tab', { name: /^Comentários/ }).click();
  await pasteLargeImage(page.getByRole('textbox', { name: 'Escrever um comentário', exact: true }));
  await expect(page.getByRole('alert')).toContainText('limite de 10 MB');
  expect(uploads).toBe(0);
  await page.getByRole('tab', { name: 'Descrição', exact: true }).click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Descrição da tarefa', exact: true });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await pasteLargeImage(editor);
  await expect(page.getByRole('alert')).toContainText('limite de 10 MB');
  await expect(editor.locator('img')).toHaveCount(0);
  expect(uploads).toBe(0);
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
});

test('new task file selection and image pasting reject oversized files before submission', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa', exact: true });
  await form.locator('input[type="file"]').setInputFiles({
    name: 'large.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  });
  await expect(form.getByRole('alert')).toContainText('limite de 10 MB');
  await expect(form.getByRole('list', { name: 'Anexos' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  await pasteLargeImage(form.getByRole('textbox', { name: 'Descrição', exact: true }));
  await expect(form.getByRole('alert')).toContainText('limite de 10 MB');
  await expect(form.getByRole('list', { name: 'Anexos' })).toHaveCount(0);
});
