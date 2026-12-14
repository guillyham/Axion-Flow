// Regression (owner, 2026-12-14, tasks 64249 and 64210): a project's Tarefas showed 00h00 in
// Atividade for delivered tasks with hours on them (11% and 114% in Progresso), because the
// number counted only the last 7 days. Atividade's number is the time spent on the task, all of
// it; its little bars still show the last days.
import { expect, test } from '@playwright/test';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

test('Atividade shows all the time spent on a task, even when none is from this week', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await postTask<{ number: number; title: string }>(page, {
    boardId: seed.boardId,
    title: 'Horas só de duas semanas atrás',
    assigneeIds: [ana.id],
    estimateMinutes: 240,
  });
  const twoWeeksAgo = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    userId: ana.id,
    workedOn: twoWeeksAgo,
    durationSeconds: 2 * 3600,
  });

  await page.goto(`/projetos/${seed.project.id}?tab=tasks`);
  await page
    .getByRole('searchbox', { name: 'Buscar tarefas do projeto' })
    .fill(String(task.number));
  const row = page.getByRole('row').filter({ hasText: task.title });

  await expect(row.locator('.activity__hours')).toHaveText('02h00');
  await expect(row).toContainText('50%');
  await expect(row.locator('.activity')).toHaveAttribute(
    'title',
    'Horas trabalhadas na tarefa; as barras mostram os últimos 7 dias',
  );
});
