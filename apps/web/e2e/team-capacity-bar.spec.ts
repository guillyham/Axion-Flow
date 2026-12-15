// Equipes › Capacidade without a running sprint: each person's hours this week against the hours
// allocated to them, as a bar with "12h / 40h · 28h livres"; overload in the warning colour; the
// 8 h default for someone whose schedule was never set; and in the dialog the tasks behind the
// hours, each with what is worked and what is left of its estimate, and Backlog suggestions.
// Screenshots in e2e/screenshots/team-capacity-bar/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, postTask, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/team-capacity-bar/${name}.png`, import.meta.url));

/** One hour every day, so the week holds 7 h whichever week the run falls in. */
const hourEveryDay = {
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

type Person = { id: string; name: string };

async function newPerson(page: Page, name: string, stamp: string): Promise<Person> {
  return createPerson<Person>(page, {
    username: `${name.toLowerCase().replaceAll(' ', '-')}-${stamp}`,
    name: `${name} ${stamp}`,
    role: 'member',
    password: 'uma-senha-longa-e2e',
  });
}

for (const theme of ['dark', 'light'] as const)
  test(`Equipes shows this week's hours as a bar, overload and default schedule (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    // Dedicated people: other specs' schedules and tasks would change these hours.
    const stamp = `${theme}-${Date.now().toString(36)}`;
    const fits = await newPerson(page, 'Semana livre', stamp);
    const over = await newPerson(page, 'Semana cheia', stamp);
    const unscheduled = await newPerson(page, 'Sem horario', stamp);
    for (const person of [fits, over]) {
      const saved = await page.request.put(`/api/v1/users/${person.id}/work-schedule`, {
        data: hourEveryDay,
      });
      expect(saved.ok()).toBe(true);
    }
    const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
      name: `Capacidade semanal ${stamp}`,
    });
    const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Semana ${stamp}`,
      teamIds: [team.id],
    });
    for (const person of [fits, over, unscheduled])
      await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: person.id });
    // Backlog work for the dialog's suggestions; suggestions need a project the person sees.
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
      name: `Cliente semana ${stamp}`,
    });
    const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
      clientId: client.id,
      name: `Projeto semana ${stamp}`,
    });
    for (const [title, estimateMinutes] of [
      ['Cabe na semana', 180],
      ['Grande demais', 600],
    ] as const)
      await postTask(page, {
        boardId: board.id,
        title,
        estimateMinutes,
        projectId: project.id,
      });
    const twoHours = await postTask<{ number: number }>(page, {
      boardId: board.id,
      title: 'Duas horas',
      estimateMinutes: 120,
      assigneeIds: [fits.id],
    });
    // 3 h worked on a 2 h task: over its estimate, and the week still counts the 2 h estimate.
    const logged = await page.request.post(`/api/v1/tasks/${twoHours.number}/time-entries`, {
      data: { userId: fits.id, workedOn: '2026-11-02', durationSeconds: 3 * 3600 },
    });
    expect(logged.ok(), await logged.text()).toBe(true);
    await postTask(page, {
      boardId: board.id,
      title: 'Nove horas',
      estimateMinutes: 540,
      assigneeIds: [over.id],
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/equipes');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const section = page.getByRole('region', { name: `Capacidade semanal ${stamp}`, exact: true });
    await openTeam(section);
    const row = (person: Person) => section.getByRole('row').filter({ hasText: person.name });
    // Each row names its period now that the column heading is only "Capacidade".
    await expect(row(fits).locator('.capacity-cell__period')).toHaveText('Semana atual');
    await expect(row(fits).locator('.capacity-bar__text')).toHaveText('2h / 7h · 5h livres');
    await expect(
      row(fits).getByRole('img', {
        name: new RegExp(
          `^Capacidade de ${fits.name}, Semana atual · .*: 2h alocadas de 7h, 5h livres$`,
        ),
      }),
    ).toBeVisible();
    await expect(row(over).locator('.capacity-bar__text')).toHaveText('9h / 7h · 2h acima');
    await expect(row(over).locator('.capacity-bar__over')).toBeVisible();
    await expect(row(over).getByRole('img', { name: /2h acima da capacidade$/ })).toBeVisible();
    await expect(row(unscheduled).locator('.capacity-bar__text')).toHaveText(
      /^0h \/ \d+h · \d+h livres$/,
    );

    await expect.poll(() => lowContrast(page), { message: `capacity-${theme}` }).toEqual([]);
    await section.screenshot({ path: screenshot(`equipes-${theme}`) });

    await row(fits)
      .getByRole('button', { name: /^Capacidade de/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
    const week = dialog.getByRole('region', { name: 'Semana atual', exact: true });
    // The same ring and "O que já tem" as a sprint participant (owner, 2026-12-03).
    await expect(
      week.getByRole('img', { name: `Ocupação de ${fits.name}: 2h de 7h (29%), 5h livres` }),
    ).toBeVisible();
    const load = week.locator('.person-occupancy__load');
    await expect(load.getByRole('heading', { level: 4 })).toHaveText('O que já tem · 1 tarefa');
    await expect(load.getByRole('listitem')).toHaveCount(1);
    await expect(load.getByRole('listitem')).toContainText('Duas horas');
    await expect(load.locator('.task-share__progress')).toHaveText(
      '3h feitas · 1h acima da estimativa de 2h',
    );
    await expect(load.locator('.task-share__progress')).toHaveAttribute('data-over', 'true');
    // Past the estimate the bar is all worked, in the urgent colour, as on the board's cards.
    await expect(load.locator('.task-share__bar')).toHaveAttribute('data-over', 'true');
    await expect(load.locator('.task-share__remaining')).toHaveCSS('width', '0px');
    const suggestion = week.getByRole('listitem').filter({ hasText: 'Cabe na semana' });
    await expect(suggestion).toContainText(`Semana ${stamp}`);
    await expect(week.getByRole('listitem').filter({ hasText: 'Grande demais' })).toHaveCount(0);
    await dialog.screenshot({ path: screenshot(`dialog-${theme}`) });
    // The hint says why the week shows the split inside the whole estimate.
    await week.getByRole('button', { name: 'Sobre O que já tem', exact: true }).hover();
    await expect(page.getByRole('tooltip')).toContainText('a estimativa inteira');
    await dialog.screenshot({ path: screenshot(`hint-${theme}`) });
    await suggestion.getByRole('button', { name: /^Atribuir a tarefa \d+$/ }).click();
    await expect(week.locator('.occupancy-ring__centre')).toContainText('5h');
    await expect(load.getByRole('listitem')).toHaveCount(2);
    await expect(
      load
        .getByRole('listitem')
        .filter({ hasText: 'Cabe na semana' })
        .locator('.task-share__progress'),
    ).toHaveText('0h feitas · 3h restantes de 3h');
    await expect(row(fits).locator('.capacity-cell .capacity-bar__text')).toHaveText(
      '5h / 7h · 2h livres',
    );
  });
