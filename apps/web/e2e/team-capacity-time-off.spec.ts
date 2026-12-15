// Equipes › Capacidade with time off (owner, 2026-12-09): someone away the whole week reads only
// "Férias dd/mm até dd/mm", with the time off's own dates and no hours (owner, 2026-12-10); someone
// away for part of it keeps the hours left, with the dates in place of the free hours; someone with
// no time off reads as before. Time off not started yet adds a "!" after the free hours, its dates
// in the hint, but only in the month it starts in (owner, 2026-12-10). Screenshots in
// e2e/screenshots/team-capacity-time-off/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, getJson, logIn, postJson, postTask, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/team-capacity-time-off/${name}.png`, import.meta.url));

/** A person's week as `PUT /users/:id/work-schedule` takes it; a day off has no hours. */
type WorkWeek = {
  days: {
    weekday: string;
    workMinutes: number;
    startsAt: string | null;
    endsAt: string | null;
    lunchStartsAt: null;
    lunchEndsAt: null;
  }[];
};

/** One hour every day, so the week holds 7 h whichever week the run falls in. */
const hourEveryDay: WorkWeek = {
  days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
    (weekday) => ({
      weekday,
      workMinutes: 60,
      startsAt: '09:00',
      endsAt: '10:00',
      lunchStartsAt: null,
      lunchEndsAt: null,
    }),
  ),
};

/** Eight and a half hours Monday to Friday: long hours, "25h30", beside the dates. */
const eightAndHalfWeekdays: WorkWeek = {
  days: hourEveryDay.days.map((day) =>
    ['saturday', 'sunday'].includes(day.weekday)
      ? { ...day, workMinutes: 0, startsAt: null, endsAt: null }
      : { ...day, workMinutes: 510, startsAt: '08:00', endsAt: '16:30' },
  ),
};

type Person = { id: string; name: string };

async function newPerson(
  page: Page,
  name: string,
  stamp: string,
  schedule: WorkWeek = hourEveryDay,
): Promise<Person> {
  const person = await createPerson<Person>(page, {
    username: `${name.toLowerCase().replaceAll(' ', '-')}-${stamp}`,
    name: `${name} ${stamp}`,
    role: 'member',
    password: 'uma-senha-longa-e2e',
  });
  const saved = await page.request.put(`/api/v1/users/${person.id}/work-schedule`, {
    data: schedule,
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  return person;
}

/** The civil day `count` days after `day`. */
function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
}

/** Minutes as the cell writes them: "25h30", "7h". */
function hoursText(minutes: number): string {
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}h${rest ? String(rest).padStart(2, '0') : ''}`;
}

/** `YYYY-MM` of the month after today's, on this machine's clock, as the browser's. */
function nextMonth(): string {
  const [year, month] = new Intl.DateTimeFormat('en-CA').format(new Date()).split('-').map(Number);
  return month === 12 ? `${year! + 1}-01` : `${year}-${String(month! + 1).padStart(2, '0')}`;
}

/** "2026-12-08" as the cell writes it, "08/12". */
const dayAndMonth = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

for (const theme of ['dark', 'light'] as const)
  test(`Equipes names the time off in the week, with the hours left (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const stamp = `${theme}-${Date.now().toString(36)}`;
    const away = await newPerson(page, 'Nina Ferias', stamp);
    const partly = await newPerson(page, 'Otto Folga', stamp, eightAndHalfWeekdays);
    const present = await newPerson(page, 'Rui Presente', stamp);
    const ahead = await newPerson(page, 'Lia Adiante', stamp);
    const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
      name: `Ferias na semana ${stamp}`,
    });
    const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Ferias ${stamp}`,
      teamIds: [team.id],
    });
    for (const person of [away, partly, present, ahead]) {
      await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
      await postTask(page, {
        boardId: board.id,
        title: `Duas horas ${person.name}`,
        estimateMinutes: 120,
        assigneeIds: [person.id],
      });
    }
    // The week the cell counts, as the API has it (the company's Monday to Sunday).
    const { week } = await getJson<{ week: { startsOn: string; endsOn: string } }>(
      page,
      `/api/v1/users/${away.id}/capacity`,
    );
    const awayDays = { startsOn: addDays(week.startsOn, -3), endsOn: addDays(week.endsOn, 5) };
    // Monday and Tuesday: begun whichever day of the week the run falls on.
    const partlyDays = { startsOn: week.startsOn, endsOn: addDays(week.startsOn, 1) };
    await postJson(page, `/api/v1/users/${away.id}/time-off`, awayDays);
    await postJson(page, `/api/v1/users/${partly.id}/time-off`, partlyDays);
    // A sprint running from this Monday for six weeks, with time off early next month: ahead of
    // today, and inside the period the cell counts.
    const sprint = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Ferias adiante ${stamp}`,
      teamIds: [team.id],
      memberIds: [ahead.id],
      isSprint: true,
      sprintStartsOn: week.startsOn,
      sprintEndsOn: addDays(week.endsOn, 40),
    });
    const participants = await page.request.put(`/api/v1/boards/${sprint.id}/sprint-participants`, {
      data: { userIds: [ahead.id] },
    });
    expect(participants.ok(), await participants.text()).toBe(true);
    const month = nextMonth();
    const aheadDays = { startsOn: `${month}-02`, endsOn: `${month}-04` };
    await postJson(page, `/api/v1/users/${ahead.id}/time-off`, aheadDays);
    const aheadText = `Férias ${dayAndMonth(aheadDays.startsOn)} até ${dayAndMonth(aheadDays.endsOn)}`;

    await page.goto('/equipes');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const section = page.getByRole('region', { name: `Ferias na semana ${stamp}`, exact: true });
    await openTeam(section);
    const cell = (person: Person) =>
      section.getByRole('row').filter({ hasText: person.name }).locator('.capacity-cell');

    await expect(cell(away).locator('.capacity-bar__text')).toHaveText(
      `Férias ${dayAndMonth(awayDays.startsOn)} até ${dayAndMonth(awayDays.endsOn)}`,
    );
    await expect(cell(away).locator('.capacity-bar__over')).toHaveCount(0);
    // Monday and Tuesday off: three days of 8h30 left, unless a holiday falls in the week.
    const { week: partlyWeek } = await getJson<{ week: { capacityMinutes: number } }>(
      page,
      `/api/v1/users/${partly.id}/capacity`,
    );
    expect(partlyWeek.capacityMinutes).toBeLessThanOrEqual(3 * 510);
    const partlyHours = hoursText(partlyWeek.capacityMinutes);
    await expect(cell(partly).locator('.capacity-bar__text')).toHaveText(
      `2h / ${partlyHours} · Férias ${dayAndMonth(partlyDays.startsOn)} até ${dayAndMonth(partlyDays.endsOn)}`,
    );
    await expect(
      cell(partly).getByRole('img', {
        name: new RegExp(`2h alocadas de ${partlyHours}, .*; Férias `),
      }),
    ).toBeVisible();
    await expect(cell(present).locator('.capacity-bar__text')).toHaveText('2h / 7h · 5h livres');
    // Next month's time off: no "!" yet, the cell reads as without it; the bar's label names it.
    const freeHours = /^\d+h(\d\d)? \/ \d+h(\d\d)? · \d+h(\d\d)? livres$/;
    await expect(cell(ahead).locator('.capacity-bar__text')).toHaveText(freeHours);
    const marker = cell(ahead).getByRole('button', { name: 'Férias marcadas', exact: true });
    await expect(marker).toHaveCount(0);
    await expect(
      cell(ahead).getByRole('img', { name: new RegExp(`; ${aheadText}$`) }),
    ).toBeVisible();
    // The whole text fits the column, without being cut.
    for (const person of [away, partly, ahead]) {
      const text = cell(person).locator('.capacity-bar__text');
      const fits = await text.evaluate((element) => element.scrollWidth <= element.clientWidth);
      expect(fits, person.name).toBe(true);
    }

    await expect.poll(() => lowContrast(page), { message: `time-off-${theme}` }).toEqual([]);
    await section.screenshot({ path: screenshot(`equipes-${theme}`) });

    // On the first of that month the "!" comes after the free hours; its hint holds the dates.
    await page.clock.setFixedTime(new Date(`${month}-01T12:00:00`));
    await page.reload();
    await expect(cell(ahead).locator('.capacity-bar__hours')).toHaveText(freeHours);
    await expect(marker).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `ahead-${theme}` }).toEqual([]);
    // In view first: the screenshot would scroll the "!" out from under the pointer.
    await section.scrollIntoViewIfNeeded();
    await marker.hover();
    await expect(page.getByRole('tooltip')).toHaveText(aheadText);
    await expect(marker).toHaveAccessibleDescription(aheadText);
    await section.screenshot({ path: screenshot(`ahead-hint-${theme}`) });
    // The "!" is its own control: clicking it does not open the person's capacity.
    await marker.click();
    await expect(page.getByRole('dialog', { name: 'Capacidade', exact: true })).toHaveCount(0);
    // From the keyboard: the bar's button, then the "!", which opens its hint on focus.
    await page.mouse.move(0, 0);
    await cell(ahead)
      .getByRole('button', { name: /^Capacidade de Lia Adiante/ })
      .focus();
    await page.keyboard.press('Tab');
    await expect(marker).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveText(aheadText);
  });
