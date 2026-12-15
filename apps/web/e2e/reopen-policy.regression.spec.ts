// Reopening ownership, destination choice for closed boards, and delivered tasks' read-only clocks.
import { expect, test, type Page } from '@playwright/test';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';
import { fileURLToPath } from 'node:url';

type Board = { id: string; name: string; stages: { id: string; timeBehaviour: string }[] };
async function finish(page: Page, assigneeIds: string[], title: string, boardId = seed.boardId) {
  const board = await getJson<Board>(page, `/api/v1/boards/${boardId}`);
  const task = await postTask<{ number: number }>(page, {
    boardId,
    title,
    assigneeIds,
  });
  let done = board.stages.find((stage) => stage.timeBehaviour === 'done');
  if (!done)
    done = await postJson(page, `/api/v1/boards/${boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    });
  await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: done!.id });
  return task;
}
test('an unassigned member has no Reabrir or stage controls, while their assigned task can reopen', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const other = await finish(page, [ana.id], 'Reopening belongs to someone else');
  const mine = await finish(page, [marcio.id], 'Reopening belongs to me');
  const ctx = await browser.newContext();
  const member = await ctx.newPage();
  await logIn(member, seed.userB);
  try {
    await member.goto(`/tasks/${other.number}`);
    await expect(member.getByRole('button', { name: 'Reabrir', exact: true })).toHaveCount(0);
    await expect(
      member.getByRole('button', { name: 'Etapa atual: Entregue', exact: true }),
    ).toHaveCount(0);
    await member.goto(`/tasks/${mine.number}`);
    await expect(member.getByRole('button', { name: 'Reabrir', exact: true })).toBeVisible();
    await expect(member.locator('.task-top-row__play')).toHaveCount(0);
    await member.getByRole('button', { name: 'Reabrir', exact: true }).click();
    const dialog = member.getByRole('dialog', { name: `Reabrir a tarefa #${mine.number}` });
    await expect(dialog.getByRole('button', { name: 'Reabrir', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(
        async () =>
          !(await getJson<{ isLocked: boolean }>(member, `/api/v1/tasks/${mine.number}`)).isLocked,
      )
      .toBe(true);
  } finally {
    await ctx.close();
  }
});
test('a locked board prompts for an available open board and Cancelar preserves the delivered task', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const source = await postJson<Board>(page, '/api/v1/boards', {
    name: 'Closed reopening source',
    memberIds: [marcio.id],
  });
  const target = await postJson<Board>(page, '/api/v1/boards', {
    name: 'Open reopening destination',
    memberIds: [marcio.id],
  });
  const hidden = await postJson<Board>(page, '/api/v1/boards', {
    name: 'Hidden reopening destination',
  });
  const locked = await postJson<Board>(page, '/api/v1/boards', {
    name: 'Locked reopening destination',
    memberIds: [marcio.id],
  });
  const task = await finish(page, [marcio.id], 'Reopen on a new board', source.id);
  for (const id of [source.id, locked.id])
    expect(
      (await page.request.patch(`/api/v1/boards/${id}`, { data: { isLocked: true } })).ok(),
    ).toBe(true);
  const ctx = await browser.newContext();
  const member = await ctx.newPage();
  await logIn(member, seed.userB);
  try {
    await member.goto(`/tasks/${task.number}`);
    await member.getByRole('button', { name: 'Reabrir', exact: true }).click();
    const dialog = member.getByRole('dialog', { name: `Reabrir a tarefa #${task.number}` });
    await expect(dialog).toContainText('Este quadro está bloqueado. Selecione outro quadro aberto');
    const boardField = pickerField(dialog, 'Quadro de destino');
    await boardField.click();
    const boardList = dialog.getByRole('listbox', { name: 'Quadro de destino', exact: true });
    await expect(boardList.getByRole('option').first()).toBeVisible();
    const offered = await boardList.getByRole('option').allTextContents();
    for (const board of [source, hidden, locked]) expect(offered).not.toContain(board.name);
    await boardField.click();
    await expect(dialog.getByRole('button', { name: 'Reabrir', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(await getJson(member, `/api/v1/tasks/${task.number}`)).toMatchObject({
      boardId: source.id,
      isLocked: true,
    });
    await member.getByRole('button', { name: 'Reabrir', exact: true }).click();
    await pickIn(dialog, 'Quadro de destino', target.name);
    await dialog.getByLabel('Motivo (opcional)').fill('Novo sprint');
    await dialog.screenshot({
      path: fileURLToPath(new URL('./screenshots/reopen-locked-board.png', import.meta.url)),
    });
    await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await getJson<{ boardId: string }>(member, `/api/v1/tasks/${task.number}`)).boardId,
      )
      .toBe(target.id);
  } finally {
    await ctx.close();
  }
});
test('delivered task clocks keep their time without a play button in the task and Eu list', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await finish(page, [ana.id], 'No play after delivery');
  await page.goto(`/tasks/${task.number}`);
  await expect(page.locator('.task-top-row__play')).toHaveCount(0);
  await page.goto('/eu');
  await pickIn(page.locator('body'), 'Situação', 'Entregues');
  const row = page.getByRole('listitem').filter({ hasText: `#${task.number}` });
  await expect(row).toBeVisible();
  await expect(
    row.getByRole('button', {
      name: new RegExp(`Iniciar.*${task.number}|Dar play.*${task.number}|Contar.*${task.number}`),
    }),
  ).toHaveCount(0);
  await expect(row.locator('.eu-play')).toHaveCount(0);
  await expect(row.locator('.eu-row__clock')).toBeVisible();
});
