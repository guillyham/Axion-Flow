// A real saved shift freezes active clocks outside its windows on the board, task and Eu.
import { expect, test } from '@playwright/test';
import { weekdays } from '@rr/shared';
import { getJson, logIn, postJson, seed } from './support/session.js';

test('play outside a saved shift stays logged and active without counting seconds', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const suffix = Date.now().toString(36);
  const account = {
    username: `shift-${suffix}`,
    password: 'timer-shift-test-123',
    name: `Shift user ${suffix}`,
  };
  const user = await postJson<{ id: string }>(page, '/api/v1/users', {
    ...account,
    role: 'member',
  });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Shift board ${suffix}`,
  });
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  await postJson(page, `/api/v1/boards/${board.id}/members`, { userId: user.id });
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()),
  );
  const startsAt = hour >= 3 ? '01:00' : '12:00';
  const endsAt = hour >= 3 ? '02:00' : '13:00';
  const saved = await page.request.put(`/api/v1/users/${user.id}/work-schedule`, {
    data: {
      days: weekdays.map((weekday) => ({
        weekday,
        workMinutes: 60,
        startsAt,
        endsAt,
        lunchStartsAt: null,
        lunchEndsAt: null,
      })),
    },
  });
  expect(saved.ok()).toBe(true);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: `Outside shift ${suffix}`,
    assigneeIds: [user.id],
  });
  await page.request.post('/api/v1/auth/logout');
  await logIn(page, account);
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Iniciar trabalho nesta tarefa' }).click();
  const pause = page.getByRole('button', { name: 'Pausar esta tarefa', exact: true });
  await expect(pause).toHaveAttribute('data-running', 'true');
  await expect(pause).toHaveText('0:00:00');
  await expect(pause).toHaveAttribute('title', /fora do turno/);
  // Wait for several real UI ticks; the counter remains zero although play is still active.
  await expect(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2200));
    await expect(pause).toHaveText('0:00:00');
  }).toPass();
  await page.goto(`/boards/${board.id}`);
  const card = page.getByRole('article').filter({ hasText: `Outside shift ${suffix}` });
  await expect(card.locator('.card-timer__clock')).toHaveText('0:00:00');
  await page.goto('/eu');
  const row = page.getByRole('listitem').filter({ hasText: `Outside shift ${suffix}` });
  await expect(row.locator('.eu-row__clock-note')).toHaveText('fora do turno · sem contar tempo');
  await expect(row.locator('.eu-row__clock')).toHaveText('0h00:00');
  await page.screenshot({ path: 'e2e/screenshots/timer-outside-shift.png' });
  await postJson(page, `/api/v1/tasks/${task.number}/timer/pause`, {});
  const time = await getJson<{ workedSeconds: number }>(page, `/api/v1/tasks/${task.number}/time`);
  expect(time.workedSeconds).toBe(0);
});
