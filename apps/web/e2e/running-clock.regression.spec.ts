// Regression: after a pause, play showed "0:00:00" on the card although the task already had
// "0h03 de 12h". A running clock shows the task's total, so play, pause, play carries on from the
// time counted before, on the board card, the task screen and the Eu list.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

/** Today as the browser counts it, the day a manual entry lands on. */
async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

async function workingStageId(page: Page): Promise<string> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  return board.stages.find((stage) => stage.name === 'Trabalhando')!.id;
}

test('play, pause, play: the clock carries on from the task’s earlier total', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await postTask<Task>(page, {
    boardId: seed.boardId,
    title: 'Relógio que continua',
    assigneeIds: [ana.id],
    estimateMinutes: 720,
  });
  await postJson(page, `/api/v1/tasks/${task.number}/move`, {
    stageId: await workingStageId(page),
  });
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    workedOn: await today(page),
    durationSeconds: 180,
    note: null,
  });

  await page.goto(`/boards/${seed.boardId}`);
  const card = page
    .getByRole('region', { name: 'Trabalhando' })
    .getByRole('article')
    .filter({ hasText: task.title });
  await expect(card).toContainText('0h03 de 12h');

  await card.getByRole('button', { name: `Dar play na tarefa ${task.number}` }).click();
  const clock = card.locator('.card-timer__clock');
  await expect(clock).toHaveText(/^0:03:0\d$/);

  await card.getByRole('button', { name: `Pausar tarefa ${task.number}` }).click();
  await expect(card).toContainText('0h03 de 12h');

  await card.getByRole('button', { name: `Dar play na tarefa ${task.number}` }).click();
  await expect(clock).toHaveText(/^0:03:\d\d$/);

  // The task screen and the Eu list count from the same total.
  await page.goto(`/tasks/${task.number}`);
  await expect(page.getByRole('button', { name: 'Pausar esta tarefa' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tempo nesta tarefa' })).toContainText('0h03');

  await page.goto('/eu');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(task.title);
  const row = page.getByRole('list', { name: 'Tarefas para mim' }).getByRole('listitem').filter({
    hasText: task.title,
  });
  await expect(row.locator('.eu-row__clock')).toHaveText(/^0h03:\d\d$/);
  await postJson(page, `/api/v1/tasks/${task.number}/timer/pause`, {});
});
