// Configurações' rows made scannable (user request 2026-11-29): the row actions (Editar, Arquivar /
// Restaurar, Desativar / Reativar, a team's Bloquear / Desbloquear and Apagar) are icons with
// their word as a tooltip and their full name for screen readers, and Usuários is a table with
// column headers. Since 2026-12-09 (owner, after Runrun.it's users list) they are Pessoa, E-mail,
// Perfil, Jornada and Férias, each one sorting the table, and a click on a cell opens the person
// at that part of the editor. A person's row has no ⋯ since 45061af6: a click opens the person,
// whose editor holds Desativar.
//
// The people and teams are made here, so the seed's keep working for the other specs.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/settings-table/${name}.png`, import.meta.url));

async function openPanel(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  return openCompanySettings(page);
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

const listRow = (tab: Locator, name: string) => tab.getByRole('listitem').filter({ hasText: name });
const personRow = (tab: Locator, name: string) => tab.getByRole('row').filter({ hasText: name });

/** An icon button: nothing written on it, its word as a tooltip, its full name for readers. */
async function expectIconButton(button: Locator, word: string): Promise<void> {
  await expect(button).toBeVisible();
  await expect(button).toHaveText('');
  await expect(button.locator('svg')).toBeVisible();
  await expect(button).toHaveAttribute('title', new RegExp(`^${word}`));
}

/** `YYYY-MM-DD`, `offset` days from today here (the browser runs on this machine's clock). */
function dayFromToday(offset: number): string {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  return new Intl.DateTimeFormat('en-CA').format(day);
}

/** `24/12`, as the table writes a day of this year. */
function shownDay(day: string): string {
  const [year, month, date] = day.split('-');
  return year === dayFromToday(0).slice(0, 4) ? `${date}/${month}` : `${date}/${month}/${year}`;
}

/**
 * Three made-up people sharing a word to search them by: one away today, one with time off to
 * come, one with neither, an email each but the last, and a longer week for the second.
 */
async function threePeople(page: Page) {
  const word = `tabela${Date.now().toString(36)}`;
  const make = async (first: string, hasEmail: boolean) =>
    createPerson<{ id: string; name: string }>(page, {
      username: `${first.toLowerCase()}-${word}`,
      name: `${first} ${word}`,
      ...(hasEmail ? { email: `${first.toLowerCase()}-${word}@example.com` } : {}),
      role: 'member',
    });
  const away = await make('Alice', true);
  const goingNext = await make('Bento', true);
  const noTimeOff = await make('Cecilia', false);
  await postJson(page, `/api/v1/users/${away.id}/time-off`, {
    startsOn: dayFromToday(-1),
    endsOn: dayFromToday(3),
  });
  await postJson(page, `/api/v1/users/${goingNext.id}/time-off`, {
    startsOn: dayFromToday(10),
    endsOn: dayFromToday(14),
  });
  // The whole week goes at once: nine hours on weekdays, the weekend off.
  const week = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
    (weekday) => ({
      weekday,
      workMinutes: weekday.startsWith('s') ? 0 : 9 * 60,
      startsAt: null,
      endsAt: null,
      lunchStartsAt: null,
      lunchEndsAt: null,
    }),
  );
  const saved = await page.request.put(`/api/v1/users/${goingNext.id}/work-schedule`, {
    data: { days: week },
  });
  expect(saved.ok(), 'Bento works 45 hours a week').toBe(true);
  return { word, away, goingNext, noTimeOff };
}

/** The names in the table, top to bottom. */
const namesShown = (tab: Locator) => tab.locator('tbody .person-name__name').allTextContents();

test('row actions are icons with a tooltip and their full accessible name', async ({ page }) => {
  await logIn(page, seed.userA);
  const suffix = Date.now().toString(36);
  const teamName = `Ícones e2e ${suffix}`;
  await postJson(page, '/api/v1/teams', { name: teamName });
  const panel = await openPanel(page);

  const teams = await openTab(panel, 'Equipes');
  const team = listRow(teams, teamName);
  await expectIconButton(team.getByRole('button', { name: `Editar ${teamName}` }), 'Editar');
  await expectIconButton(team.getByRole('button', { name: `Arquivar ${teamName}` }), 'Arquivar');
  await expectIconButton(team.getByRole('button', { name: `Bloquear ${teamName}` }), 'Bloquear');
  await expectIconButton(team.getByRole('button', { name: `Apagar ${teamName}` }), 'Apagar');
  await team.getByRole('button', { name: `Bloquear ${teamName}` }).click();
  await expectIconButton(
    team.getByRole('button', { name: `Desbloquear ${teamName}` }),
    'Desbloquear',
  );
  await team.getByRole('button', { name: `Arquivar ${teamName}` }).click();

  await teams.getByRole('switch', { name: /^Mostrar arquivados/ }).check();
  await expectIconButton(
    listRow(teams, teamName).getByRole('button', { name: `Restaurar ${teamName}` }),
    'Restaurar',
  );

  // Usuários: no ⋯ on the row (45061af6); the person opens in place, with Desativar on top.
  const users = await openTab(panel, 'Usuários');
  const someone = personRow(users, seed.userB.name);
  await expect(someone.getByRole('button', { name: /^Opções de/ })).toHaveCount(0);
  await someone.getByRole('button', { name: `Editar ${seed.userB.name}`, exact: true }).click();
  const editor = panel.getByRole('region', { name: `Editar ${seed.userB.name}`, exact: true });
  await expect(editor.getByRole('button', { name: 'Desativar', exact: true })).toBeVisible();
});

test('Usuários is a table: Pessoa, E-mail, Perfil, Jornada and Férias', async ({ page }) => {
  await logIn(page, seed.userA);
  const { word, away, goingNext, noTimeOff } = await threePeople(page);
  const users = await openTab(await openPanel(page), 'Usuários');

  await expect(users.getByRole('columnheader')).toHaveText([
    'Pessoa',
    'E-mail',
    'Perfil',
    'Jornada',
    'Férias',
  ]);

  // The name with the username under it, then the email, the profile, the week and time off.
  const awayRow = personRow(users, away.name);
  await expect(awayRow.getByRole('cell').first()).toContainText(/alice-\S+$/);
  await expect(awayRow.getByRole('cell')).toHaveText([
    /Alice/,
    `alice-${word}@example.com`,
    'Membro',
    '40 h/semana',
    `Até ${shownDay(dayFromToday(3))}`,
  ]);
  await expect(personRow(users, goingNext.name).getByRole('cell').nth(4)).toHaveText(
    `A partir de ${shownDay(dayFromToday(10))}`,
  );
  await expect(personRow(users, noTimeOff.name).getByRole('cell').nth(1)).toHaveText('–');
  await expect(personRow(users, noTimeOff.name).getByRole('cell').nth(4)).toHaveText('–');

  // The columns line up from row to row; "você" stays on one's own row.
  const me = personRow(users, seed.userA.name);
  await expect(me.getByRole('cell').first()).toContainText('você');
  const profileX = async (r: Locator) => (await r.getByRole('cell').nth(2).boundingBox())!.x;
  expect(await profileX(me)).toBe(await profileX(awayRow));

  // Search finds by email too.
  const search = users.getByRole('searchbox', { name: 'Buscar em usuários', exact: true });
  await search.fill(`bento-${word}@example.com`);
  await expect(users.getByRole('row')).toHaveCount(2);
});

test('every heading of Usuários sorts it, and a second click turns it around', async ({ page }) => {
  await logIn(page, seed.userA);
  const { word, away, goingNext, noTimeOff } = await threePeople(page);
  const users = await openTab(await openPanel(page), 'Usuários');
  await users.getByRole('searchbox', { name: 'Buscar em usuários', exact: true }).fill(word);
  const heading = (name: string) => users.getByRole('columnheader', { name });
  const sortBy = (name: string) => heading(name).getByRole('button').click();

  // By name, A to Z, to begin with.
  await expect(heading('Pessoa')).toHaveAttribute('aria-sort', 'ascending');
  expect(await namesShown(users)).toEqual([away.name, goingNext.name, noTimeOff.name]);

  // Férias: who is away first, then who goes next.
  await sortBy('Férias');
  await expect(heading('Férias')).toHaveAttribute('aria-sort', 'ascending');
  await expect(heading('Pessoa')).toHaveAttribute('aria-sort', 'none');
  expect(await namesShown(users)).toEqual([away.name, goingNext.name, noTimeOff.name]);
  await sortBy('Férias');
  expect(await namesShown(users)).toEqual([noTimeOff.name, goingNext.name, away.name]);

  // Jornada: the longest week first.
  await sortBy('Jornada');
  await expect(heading('Jornada')).toHaveAttribute('aria-sort', 'descending');
  expect((await namesShown(users))[0]).toBe(goingNext.name);

  // E-mail: A to Z, and who has none stays last either way.
  await sortBy('E-mail');
  expect(await namesShown(users)).toEqual([away.name, goingNext.name, noTimeOff.name]);
  await sortBy('E-mail');
  expect(await namesShown(users)).toEqual([goingNext.name, away.name, noTimeOff.name]);
});

test('a cell opens the person at its part of the editor', async ({ page }) => {
  await logIn(page, seed.userA);
  const { away } = await threePeople(page);
  const panel = await openPanel(page);
  const users = await openTab(panel, 'Usuários');
  const editor = panel.getByRole('region', { name: `Editar ${away.name}`, exact: true });
  const back = () => editor.getByRole('button', { name: 'Usuários', exact: true }).click();

  await personRow(users, away.name).getByRole('cell').nth(1).click();
  await expect(editor.getByLabel(`E-mail de ${away.name}`)).toBeFocused();
  await back();

  await personRow(users, away.name).getByRole('cell').nth(2).click();
  await expect(editor.getByRole('combobox', { name: /^Perfil de / })).toBeFocused();
  await back();

  await personRow(users, away.name).getByRole('cell').nth(3).click();
  const week = editor.getByRole('group', { name: `Jornada de ${away.name}` });
  await expect(week).toBeInViewport();
  await expect(editor.locator('[data-person-section="schedule"] :focus')).toHaveCount(1);
  await back();

  await personRow(users, away.name).getByRole('cell').nth(4).click();
  const timeOff = editor.getByRole('region', { name: `Férias e folgas de ${away.name}` });
  await expect(timeOff).toBeInViewport();
  await expect(timeOff.getByRole('button', { name: 'Adicionar férias ou folga' })).toBeFocused();
});

test('the icons and the Usuários table read well in dark and light', async ({ page }) => {
  await logIn(page, seed.userA);
  const { word, away } = await threePeople(page);
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const panel = await openPanel(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const users = await openTab(panel, 'Usuários');
    await users.getByRole('columnheader', { name: 'Férias' }).getByRole('button').click();
    await expect(personRow(users, away.name).getByRole('cell').nth(4)).toContainText('Até');
    await expect
      .poll(() => lowContrast(page), { message: `contrast on Usuários (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`users-${theme}`) });

    // The person editor, with the panel's × in its corner (person-editor-close.regression).
    const search = users.getByRole('searchbox', { name: 'Buscar em usuários', exact: true });
    await search.fill(word);
    await personRow(users, away.name).getByRole('cell').nth(4).click();
    await expect(panel.getByRole('region', { name: `Editar ${away.name}` })).toBeVisible();
    await expect
      .poll(() => lowContrast(page), { message: `contrast on a person (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`person-${theme}`) });
    await panel.getByRole('button', { name: 'Usuários', exact: true }).click();
    await search.fill('');

    await openTab(panel, 'Equipes');
    await expect
      .poll(() => lowContrast(page), { message: `contrast on Equipes (${theme})` })
      .toEqual([]);
    await page.screenshot({ path: screenshot(`teams-${theme}`) });
    await page.keyboard.press('Escape');
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});
