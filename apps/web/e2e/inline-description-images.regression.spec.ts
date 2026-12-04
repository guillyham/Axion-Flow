// Pasted images and their point comments belong inside the description, at the paste position.
import { expect, test } from '@playwright/test';
import { getJson, logIn, postTask, seed } from './support/session.js';
import { pickIn } from './support/pickers.js';

test('keeps and resizes a pasted image between its surrounding text', async ({ page }) => {
  await logIn(page, seed.userA);
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Imagem dentro da descrição',
    description: '<p>Antes depois</p>',
  });
  await page.goto(`/tasks/${task.number}`);
  await page.locator('.task-description__edit').click();
  const editor = page.getByRole('textbox', { name: 'Descrição da tarefa', exact: true });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toBeFocused();
  await editor.evaluate(async (element) => {
    (element as HTMLElement).focus();
    const range = document.createRange();
    range.setStart(element.querySelector('p')!.firstChild!, 6);
    range.collapse(true);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 120;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#164f9c';
    ctx.fillRect(0, 0, 240, 120);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), 'image/png'),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'inline.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  await expect(editor.locator('.inline-task-image img')).toBeVisible();
  await expect(editor.locator('p').first()).toHaveText('Antes ');
  await expect(editor.locator('p').last()).toHaveText('depois');
  const handle = editor.getByRole('button', { name: 'Redimensionar imagem' });
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    handleBox.x + handleBox.width / 2 - 80,
    handleBox.y + handleBox.height / 2,
    { steps: 5 },
  );
  await page.mouse.up();
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await getJson<{ description: string | null }>(page, `/api/v1/tasks/${task.number}`))
          .description,
    )
    .toContain('width="160"');
  await page.reload();
  const image = editor.locator('.inline-task-image');
  await expect(image.locator('img')).toBeVisible();
  expect((await image.locator('img').boundingBox())!.width).toBeCloseTo(160, 0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a new-task description keeps its pasted image after task creation', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Imagem na nova tarefa');
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  const editor = form.locator('[contenteditable="true"]');
  await editor.fill('Antes da imagem');
  await editor.press('End');
  await editor.evaluate(async (element) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 60;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1260a0';
    ctx.fillRect(0, 0, 120, 60);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), 'image/png'),
    );
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([blob], 'nova.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }),
    );
  });
  await expect(editor.locator('.inline-task-image img')).toBeVisible();
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  const { items } = await getJson<{ items: { number: number; description: string }[] }>(
    page,
    `/api/v1/tasks?boardId=${seed.boardId}&search=Imagem%20na%20nova%20tarefa`,
  );
  const task = items.find((item) => item.description?.includes('data-attachment-id'))!;
  expect(task).toBeTruthy();
  expect(task.description).not.toContain('blob:');
  await page.goto(`/tasks/${task.number}`);
  await expect(page.locator('.task-description .inline-task-image img')).toBeVisible();
});
