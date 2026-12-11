// Tempo reads the saved Jornada and colors the entire daily column against that day's target.
import { expect, test, type Page } from '@playwright/test';
import { defaultWorkSchedule, localDate, weekdays, type WorkDay } from '@rr/shared';
import { dayLabel, weekDates } from '../src/eu/week.js';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

const weekdayOf = (date: string) => weekdays[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];
const dayColumn = (page: Page, date: string) =>
  page.locator('.eu-day').filter({
    has: page.getByRole('button', { name: `Ver registros de ${dayLabel(date)}`, exact: true }),
  });

async function palette(page: Page, token: string) {
  return page.locator('.eu-time').evaluate((element, name) => {
    const sample = document.createElement('span');
    sample.style.color = getComputedStyle(element).getPropertyValue(name);
    return sample.style.color;
  }, token);
}

test('configured 8h30 targets drive red/green bars, empty days and weekly totals in both themes', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const schedule: WorkDay[] = defaultWorkSchedule().map((day) =>
    day.workMinutes
      ? {
          ...day,
          workMinutes: 510,
          startsAt: '07:00',
          endsAt: '16:30',
        }
      : day,
  );
  const saveSchedule = async (days: WorkDay[]) => {
    const response = await page.request.put(`/api/v1/users/${ana.id}/work-schedule`, {
      data: { days },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await saveSchedule(schedule);
  const dates = weekDates(localDate(new Date(), 'America/Sao_Paulo'));
  const working = dates.filter((date) => !['saturday', 'sunday'].includes(weekdayOf(date)!));
  const under = working[0]!;
  const met = working[1]!;
  const over = working[2]!;
  const empty = working[3]!;
  const off = dates.find((date) => ['saturday', 'sunday'].includes(weekdayOf(date)!))!;
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Configured daily targets',
  });
  for (const [workedOn, minutes] of [
    [under, 500],
    [met, 510],
    [over, 540],
    [off, 60],
  ] as const) {
    await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
      workedOn,
      durationSeconds: minutes * 60,
    });
  }
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Tempo', exact: true }).click();
  await expect(page.locator('.eu-week__goal')).toContainText('8h30');
  await expect(page.locator('.eu-week__totals')).toContainText('de 42h30');
  await expect(dayColumn(page, under)).toHaveAttribute('data-status', 'under');
  await expect(dayColumn(page, met)).toHaveAttribute('data-status', 'met');
  await expect(dayColumn(page, over)).toHaveAttribute('data-status', 'over');
  await expect(dayColumn(page, off)).toHaveAttribute('data-status', 'off');
  await expect(dayColumn(page, empty)).toHaveAttribute('data-status', 'under');
  await expect(dayColumn(page, empty)).toContainText('faltam 8h30');
  expect(
    (await dayColumn(page, empty).locator('.eu-day__fill').boundingBox())!.height,
  ).toBeGreaterThan(0);
  for (const theme of ['dark', 'light']) {
    const switchName = theme === 'dark' ? 'Mudar para o tema escuro' : 'Mudar para o tema claro';
    const switchTheme = page.getByRole('button', { name: switchName, exact: true });
    if (await switchTheme.count()) await switchTheme.click();
    await expect(
      page.getByRole('button', {
        name: theme === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro',
        exact: true,
      }),
    ).toBeVisible();
    const red = await palette(page, '--color-danger-text');
    const green = await palette(page, '--color-live');
    for (const date of [under, over, empty])
      await expect(dayColumn(page, date).locator('.eu-day__fill')).toHaveCSS(
        'background-color',
        red,
      );
    await expect(dayColumn(page, off).locator('.eu-day__fill')).toHaveCSS(
      'background-color',
      await palette(page, '--color-text-off'),
    );
    await expect(dayColumn(page, off).locator('.eu-day__over')).toHaveCount(0);
    await expect(dayColumn(page, over).locator('.eu-day__over')).toHaveCSS('background-color', red);
    await expect(dayColumn(page, met).locator('.eu-day__fill')).toHaveCSS(
      'background-color',
      green,
    );
    await page.screenshot({ path: `e2e/screenshots/eu-scheduled-hours-${theme}.png` });
  }
  await dayColumn(page, off).getByRole('button', { name: 'Ajustar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
  await expect(dialog.locator('.eu-summary__line')).toContainText('de 0h00');
  expect(await dialog.locator('.eu-summary__base').getAttribute('style')).not.toMatch(
    /NaN|Infinity/,
  );
  await page.keyboard.press('Escape');

  // Changing the saved Jornada refreshes the open chart, including differing weekday targets.
  await saveSchedule(
    schedule.map((day) => (day.weekday === weekdayOf(under) ? { ...day, workMinutes: 500 } : day)),
  );
  await expect(dayColumn(page, under)).toHaveAttribute('data-status', 'met');
  await expect(page.locator('.eu-week__goal')).toContainText('conforme jornada');
  await expect(page.locator('.eu-week__totals')).toContainText('de 42h20');
  await postJson(page, `/api/v1/users/${ana.id}/time-off`, { startsOn: over, endsOn: over });
  await expect(page.locator('.eu-week__totals')).toContainText('de 33h50');
  // Time off asks for nothing and says why: "Férias", not the "folga" of a day without a shift.
  await expect(dayColumn(page, over)).toHaveAttribute('data-status', 'timeOff');
  await expect(dayColumn(page, over)).toContainText('Férias');
  await expect(dayColumn(page, over)).not.toContainText('folga');
  // A company holiday this week takes a day from everyone's capacity, so it goes away again even
  // when this test fails: left behind, it cut team-capacity-bar's 7 h week to 6 h (2026-12-04).
  const companyHoliday = await postJson<{ id: string }>(page, '/api/v1/holidays', {
    name: 'Company holiday',
    holidayOn: met,
  });
  try {
    await postJson(page, '/api/v1/holidays', {
      name: 'Personal holiday',
      holidayOn: under,
      userId: ana.id,
    });
    for (const date of [met, under]) {
      await expect(dayColumn(page, date)).toHaveAttribute('data-status', 'off');
      await expect(dayColumn(page, date)).toContainText('folga');
      await expect(dayColumn(page, date).locator('.eu-day__over')).toHaveCount(0);
      await expect(dayColumn(page, date).locator('.eu-day__fill')).toHaveCSS(
        'background-color',
        await palette(page, '--color-text-off'),
      );
    }
    await expect(page.locator('.eu-week__totals')).toContainText('de 17h00');
  } finally {
    const removed = await page.request.delete(`/api/v1/holidays/${companyHoliday.id}`);
    expect(removed.ok(), await removed.text()).toBe(true);
  }
});
