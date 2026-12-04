// Screenshots pasted into tasks/comments, and point comments kept after reload and resizing.
import { expect, test, type Locator } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

async function pasteScreenshot(target: Locator) {
  await target.evaluate(async (element) => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 400;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 800, 400);
    context.fillStyle = '#164f9c';
    context.fillRect(100, 200, 280, 100);
    context.fillStyle = '#111111';
    context.font = '32px sans-serif';
    context.fillText('Imagem para revisão', 50, 80);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((result) => resolve(result!), 'image/png'),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'captura.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
}

test('a comment can consist only of a pasted image with a simple image preview', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Comentário com captura',
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Comentários/ }).click();
  await pasteScreenshot(page.getByRole('textbox', { name: 'Escrever um comentário' }));
  const send = page.getByRole('button', { name: 'Enviar comentário', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  const comment = page.getByRole('article', { name: /^Comentário de/ });
  await expect(comment.getByRole('link', { name: 'Baixar captura.png' })).toBeVisible();
  await expect(comment.getByRole('img', { name: 'captura.png' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await getJson<{ items: { body: string; attachments: unknown[] }[] }>(
    page,
    `/api/v1/tasks/${task.number}/comments`,
  );
  expect(saved.items[0]!.body).toBe('');
  expect(saved.items[0]!.attachments).toHaveLength(1);
});
