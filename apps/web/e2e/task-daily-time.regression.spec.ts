// Ajustar tempo shows recorded workdays as well as the separate manual-adjustment audit history.
import { expect, test } from '@playwright/test';
import { localDate } from '@rr/shared';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

test('daily timer and adjustment totals stay visible and refresh after applying an adjustment', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tempo por dia e2e',
    assigneeIds: [ana.id],
  });
  const today = localDate(new Date(), 'America/Sao_Paulo');
  const yesterday = localDate(new Date(Date.now() - 86400_000), 'America/Sao_Paulo');
  for (const [workedOn, durationSeconds] of [
    [today, 1800],
    [yesterday, 3600],
  ] as const) {
    await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
      workedOn,
      durationSeconds,
    });
  }
  const started = await postJson<{ entry: { startedAt: string } }>(
    page,
    `/api/v1/tasks/${task.number}/timer/start`,
    {},
  );
  await expect
    .poll(() => Date.now() - Date.parse(started.entry.startedAt))
    .toBeGreaterThanOrEqual(1000);
  await postJson(page, `/api/v1/tasks/${task.number}/timer/pause`, {});
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar tempo', exact: true });
  const daily = dialog.getByRole('region', { name: 'Tempo registrado por dia', exact: true });
  await expect(daily).toBeVisible();
  await expect(daily.getByRole('columnheader')).toHaveText(['Data', 'Play', 'Ajustes', 'Total']);
  const dayRow = (day: string) =>
    daily.getByRole('row').filter({ hasText: day.split('-').reverse().join('/') });
  await expect(dayRow(today).getByRole('cell').nth(1)).toHaveText(/^0h00:\d{2}$/);
  await expect(dayRow(today).getByRole('cell').nth(2)).toHaveText('+0h30:00');
  await expect(dayRow(yesterday).getByRole('cell').nth(2)).toHaveText('+1h00:00');
  await dialog.getByLabel('Minutos', { exact: true }).fill('15');
  await dialog.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(dayRow(today).getByRole('cell').nth(2)).toHaveText('+0h45:00');
  await expect(
    dialog.getByRole('region', { name: 'Histórico de ajustes desta tarefa' }),
  ).toContainText('+0:15');
  await dialog.getByLabel('Dia do ajuste', { exact: true }).fill(yesterday);
  await expect(dialog).toContainText('Seu total neste dia após o ajuste: 1h00');
  await expect(daily.getByRole('row')).toHaveCount(3);
  await page.screenshot({ path: 'e2e/screenshots/task-daily-time.png' });
});

test('a task without recorded time shows a clear empty daily history', async ({ page }) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Sem tempo por dia e2e',
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const daily = page
    .getByRole('dialog', { name: 'Ajustar tempo', exact: true })
    .getByRole('region', { name: 'Tempo registrado por dia', exact: true });
  await expect(daily).toContainText('Nenhum tempo registrado nesta tarefa.');
  await expect(daily.getByRole('table')).toHaveCount(0);
});

test('adjusts the person who recorded a past day and caps an oversized subtraction at zero', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Zerar o dia de outra pessoa e2e',
  });
  const today = localDate(new Date(), 'America/Sao_Paulo');
  const yesterday = localDate(new Date(Date.now() - 86400_000), 'America/Sao_Paulo');
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    workedOn: today,
    durationSeconds: 1320,
  });
  await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
    workedOn: yesterday,
    durationSeconds: 3484,
    userId: marcio.id,
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar tempo', exact: true });
  await dialog.getByLabel('Dia do ajuste', { exact: true }).fill(yesterday);
  await expect(dialog.getByRole('combobox', { name: 'Pessoa', exact: true })).toHaveValue(
    marcio.id,
  );
  await dialog.getByRole('button', { name: 'Subtrair tempo', exact: true }).click();
  await dialog.getByLabel('Minutos', { exact: true }).fill('58');
  await expect(dialog).toContainText(`Total de ${marcio.name} neste dia após o ajuste: 0h00:04`);
  await dialog.getByLabel('Minutos', { exact: true }).fill('59');
  await expect(dialog).toContainText(`Total de ${marcio.name} neste dia após o ajuste: 0h00:00`);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect
    .poll(async () => {
      const time = await getJson<{ people: { userId: string; workedSeconds: number }[] }>(
        page,
        `/api/v1/tasks/${task.number}/time`,
      );
      return time.people.find((person) => person.userId === marcio.id)?.workedSeconds;
    })
    .toBe(0);
  await expect(dialog.getByRole('combobox', { name: 'Pessoa', exact: true })).toHaveValue(
    marcio.id,
  );
  await expect(dialog).toContainText(`Total de ${marcio.name} neste dia após o ajuste: 0h00:00`);
  const ownTime = await getJson<{ people: { userId: string; workedSeconds: number }[] }>(
    page,
    `/api/v1/tasks/${task.number}/time`,
  );
  expect(ownTime.people.find((person) => person.userId === ana.id)?.workedSeconds).toBe(1320);
  await page.screenshot({ path: 'e2e/screenshots/zero-day-time-adjustment.png' });
});

test('imported time is separate from the timer and negative adjustments keep their sign', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Importado por dia e2e',
  });
  await page.route(`**/api/v1/tasks/${task.number}/time/days`, (route) =>
    route.fulfill({
      json: {
        taskNumber: task.number,
        hasRunningTimer: false,
        items: [
          {
            workedOn: '2026-11-30',
            timerSeconds: 3600,
            manualSeconds: -600,
            importedSeconds: 1800,
            totalSeconds: 4800,
          },
        ],
        people: [],
        running: [],
      },
    }),
  );
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Ajustar o tempo desta tarefa' }).click();
  const daily = page.getByRole('region', { name: 'Tempo registrado por dia', exact: true });
  await expect(daily.getByRole('columnheader')).toHaveText([
    'Data',
    'Play',
    'Importado',
    'Ajustes',
    'Total',
  ]);
  await expect(daily.getByRole('cell')).toHaveText([
    '30/11/2026',
    '1h00:00',
    '0h30:00',
    '−0h10:00',
    '1h20:00',
  ]);
});
