// Anexos says when a file arrived the way task.dc.html does: "hoje às 10:40" for a file from
// today, like the comments, not a full date and time ("28/11/2026, 20:53").
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

test('a file sent today reads "hoje às hh:mm" in Anexos', async ({ page }) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tarefa com um anexo de hoje',
  });
  const upload = await page.request.post(`/api/v1/tasks/${task.number}/attachments`, {
    multipart: {
      file: { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('notas') },
    },
  });
  expect(upload.ok()).toBe(true);

  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Anexos/ }).click();

  const file = page.getByRole('listitem').filter({ hasText: 'notas.txt' });
  await expect(file).toContainText(
    new RegExp(`enviado por ${seed.userA.name}, hoje às \\d{2}:\\d{2}`),
  );
});
