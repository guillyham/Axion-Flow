// Multiline fields use the app's typeface and give each typed line enough room and padding.
import { expect, test } from '@playwright/test';
import { getJson, logIn, postJson, seed } from './support/session.js';

test('the reopening reason uses the same font as the form and displays both lines without clipping', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Motivo com duas linhas e2e',
  });
  const board = await getJson<{ stages: { id: string; timeBehaviour: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  const done = board.stages.find((stage) => stage.timeBehaviour === 'done')!;
  await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: done.id });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: `Reabrir a tarefa #${task.number}`,
    exact: true,
  });
  const reason = dialog.getByRole('textbox', { name: 'Motivo (opcional)' });
  await reason.fill('Primeira linha do motivo\nSegunda linha do motivo');
  const metrics = await reason.evaluate((element) => {
    const field = element as HTMLTextAreaElement;
    const style = getComputedStyle(field);
    return {
      font: style.fontFamily,
      formFont: getComputedStyle(field.closest('form')!).fontFamily,
      scrollHeight: field.scrollHeight,
      clientHeight: field.clientHeight,
      paddingTop: parseFloat(style.paddingTop),
      paddingBottom: parseFloat(style.paddingBottom),
    };
  });
  expect(metrics.font).toBe(metrics.formFont);
  expect(metrics.paddingTop).toBeGreaterThan(0);
  expect(metrics.paddingBottom).toBeGreaterThan(0);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
  await page.screenshot({ path: 'e2e/screenshots/text-field-alignment.png' });
});
