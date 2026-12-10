// Eu › Tempo › Ajustar registros › Ajustar horas (owner, 2026-12-10): the list shows the person's
// open tasks; "Mostrar as feitas no dia atual" adds the ones they delivered on the day being
// adjusted, so hours can go on work finished that day.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

async function deliveredStageId(page: Page): Promise<string> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  return board.stages.find((stage) => stage.name === 'Entregue')!.id;
}

test('Ajustar horas adds the tasks delivered that day when asked', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  // One word both titles share and no other task has, so the search shows just these two.
  const marker = `Feitas${Date.now()}`;
  const open = await postTask<Task>(page, {
    boardId: seed.boardId,
    title: `${marker} ainda aberta`,
    assigneeIds: [ana.id],
  });
  const delivered = await postTask<Task>(page, {
    boardId: seed.boardId,
    title: `${marker} entregue hoje`,
    assigneeIds: [ana.id],
  });
  await postJson(page, `/api/v1/tasks/${delivered.number}/move`, {
    stageId: await deliveredStageId(page),
  });

  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Tempo' }).click();
  await page.getByRole('button', { name: 'Ajustar este dia' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
  await dialog.getByRole('textbox', { name: 'Buscar tarefa' }).fill(marker);
  const rows = dialog.getByRole('listitem');

  const doneThatDay = dialog.getByRole('switch', { name: 'Mostrar as feitas no dia atual' });
  await expect(doneThatDay).not.toBeChecked();
  await expect(rows.filter({ hasText: open.title })).toBeVisible();
  await expect(rows.filter({ hasText: delivered.title })).toHaveCount(0);

  await doneThatDay.check();
  await expect(rows.filter({ hasText: delivered.title })).toBeVisible();
  await expect(rows.filter({ hasText: open.title })).toBeVisible();
  // Hours go on the delivered task like on any other.
  await expect(
    dialog.getByRole('button', { name: `Adicionar horas na tarefa ${delivered.number}` }),
  ).toBeVisible();

  await doneThatDay.uncheck();
  await expect(rows.filter({ hasText: delivered.title })).toHaveCount(0);
});
