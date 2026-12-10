// The company settings modal made lighter (user request 2026-11-29, "real bad" before):
// - every section opens with only its "Adicionar …" button; clicking it shows the form, focused on
//   the first field, with Salvar and Cancelar; Cancelar or Esc closes the form, never the panel;
// - what a section is for sits behind a "?" beside its title (Tab reaches it, Esc closes it);
// - Usuários: a person's Jornada (hours per weekday, shift, lunch) and Férias e folgas are saved
//   and shown again after a reload, and a lunch outside the shift is refused in pt-BR.
// Also AA contrast and screenshots of the new parts, dark and light.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/company-settings/${name}.png`, import.meta.url));

async function openPanel(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  return openCompanySettings(page);
}

async function openTab(panel: Locator, name: string): Promise<Locator> {
  await panel.getByRole('tab', { name }).click();
  return panel.getByRole('tabpanel', { name });
}

// Usuários is a table: a person is a row.
const row = (tab: Locator, name: string) => tab.getByRole('row').filter({ hasText: name });

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

const SECTIONS = [
  { tab: 'Tipos', add: 'Adicionar tipo', firstField: 'Nome do novo tipo' },
  { tab: 'Projetos', add: 'Adicionar projeto', firstField: 'Nome do novo projeto' },
  { tab: 'Clientes', add: 'Adicionar cliente', firstField: 'Nome do novo cliente' },
  { tab: 'Tags', add: 'Adicionar tag', firstField: 'Nome da nova tag' },
  { tab: 'Equipes', add: 'Adicionar equipe', firstField: 'Nome da nova equipe' },
  { tab: 'Usuários', add: 'Adicionar usuário', firstField: 'Nome da nova pessoa' },
  {
    tab: 'Motivos de justificativa',
    add: 'Adicionar motivo',
    firstField: 'Nome do novo motivo',
  },
] as const;

test('each section opens with only its Adicionar button; clicking it shows the form', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const panel = await openPanel(page);

  for (const section of SECTIONS) {
    const tab = await openTab(panel, section.tab);
    const firstField = tab.getByRole('textbox', { name: section.firstField });
    const addButton = tab.getByRole('button', { name: section.add });
    await expect(addButton, section.tab).toBeVisible();
    await expect(firstField, section.tab).toHaveCount(0);

    await addButton.click();
    await expect(firstField, section.tab).toBeFocused();
    await expect(tab.getByRole('button', { name: 'Salvar', exact: true })).toBeVisible();
    await tab.getByRole('button', { name: 'Cancelar' }).click();
    await expect(firstField, section.tab).toHaveCount(0);
    await expect(addButton).toBeFocused();

    // Esc closes the form and leaves the panel open.
    await addButton.click();
    await firstField.fill('rascunho');
    await page.keyboard.press('Escape');
    await expect(firstField, section.tab).toHaveCount(0);
    await expect(panel).toBeVisible();
    // What was typed is gone when the form opens again.
    await addButton.click();
    await expect(firstField).toHaveValue('');
    await page.keyboard.press('Escape');
  }
});

test('the ? beside a section title opens its hint, by mouse or keyboard; Esc closes it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const panel = await openPanel(page);

  const clients = await openTab(panel, 'Clientes');
  // No paragraph of explanation above the list any more.
  await expect(clients.getByText('Os clientes da empresa.')).toHaveCount(0);
  const help = clients.getByRole('button', { name: 'Ajuda: Clientes' });
  await help.click();
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  const hint = clients.getByRole('note', { name: 'Ajuda: Clientes' });
  await expect(hint).toContainText('Os clientes da empresa.');
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(help).toBeFocused();

  // Keyboard only: Tab reaches the ?, Enter opens it.
  const users = await openTab(panel, 'Usuários');
  await panel.getByRole('tab', { name: 'Usuários' }).focus();
  await page.keyboard.press('Tab');
  await expect(users.getByRole('button', { name: 'Ajuda: Usuários' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(users.getByRole('note', { name: 'Ajuda: Usuários' })).toContainText(
    'As pessoas da empresa',
  );
  // A click elsewhere closes it too.
  await users.getByRole('heading', { name: 'Usuários' }).click();
  await expect(users.getByRole('note')).toHaveCount(0);

  // Perfis and Erros have their ? as well.
  const profiles = await openTab(panel, 'Perfis');
  await profiles.getByRole('button', { name: 'Ajuda: Perfis de permissão' }).click();
  await expect(profiles.getByRole('note')).toContainText('Monte o perfil uma vez');
  await page.keyboard.press('Escape');
  const errors = await openTab(panel, 'Erros');
  await errors.getByRole('button', { name: 'Ajuda: Erros' }).click();
  await expect(errors.getByRole('note')).toContainText('Erros que as pessoas encontraram');
});

test("a person's schedule and a vacation are saved and shown again after a reload", async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Jornada e2e ${suffix}`;
  await logIn(page, seed.userA);
  await createPerson(page, {
    username: `jornada-e2e-${suffix}`,
    name,
    role: 'member',
  });
  const panel = await openPanel(page);
  const tab = await openTab(panel, 'Usuários');

  await row(tab, name)
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  const editor = page.getByRole('region', { name: `Editar ${name}`, exact: true });
  const week = editor.getByRole('group', { name: `Jornada de ${name}` });
  await expect(week).toContainText('Ainda não definida');
  // The default week opens as one line; a week that differs by day needs the table.
  await week.getByRole('button', { name: 'Ajustar um dia' }).click();
  await expect(week).toContainText('Ainda não definida');
  await expect(week.getByRole('textbox', { name: 'Carga horária de segunda-feira' })).toHaveValue(
    '8',
  );

  // A lunch outside the shift is refused before saving, in pt-BR.
  await week.getByLabel('Início do almoço de segunda-feira').fill('17:30');
  await week.getByLabel('Fim do almoço de segunda-feira').fill('18:30');
  await expect(week.getByRole('alert')).toHaveText(
    'Segunda-feira: O almoço precisa ficar dentro do turno.',
  );
  await expect(editor.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
  await week.getByLabel('Início do almoço de segunda-feira').fill('12:00');
  await week.getByLabel('Fim do almoço de segunda-feira').fill('13:00');

  // Friday is a half day, 08:00 to 12:00 with no lunch; Saturday a morning of 4 hours.
  await week.getByRole('textbox', { name: 'Carga horária de sexta-feira' }).fill('4');
  await week.getByLabel('Fim do turno de sexta-feira').fill('12:00');
  await week.getByLabel('Início do almoço de sexta-feira').fill('');
  await week.getByLabel('Fim do almoço de sexta-feira').fill('');
  await week.getByRole('textbox', { name: 'Carga horária de sábado' }).fill('3:30');
  await week.getByLabel('Início do turno de sábado').fill('08:00');
  await week.getByLabel('Fim do turno de sábado').fill('11:30');
  await expect(week).toContainText('Total: 39:30 h por semana');
  await editor.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(editor).toHaveCount(0);
  // The table's Jornada column follows the saved week.
  await expect(row(tab, name)).toContainText('39:30 h/semana');

  // Férias e folgas: added from the person's editor, saved at once.
  await row(tab, name)
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  const timeOff = tab.getByRole('region', { name: `Férias e folgas de ${name}` });
  await timeOff.getByRole('button', { name: 'Adicionar férias ou folga' }).click();
  await timeOff.getByLabel('Início — Novo período de folga').fill('2030-12-24');
  await timeOff.getByLabel('Fim — Novo período de folga').fill('2030-12-20');
  await expect(timeOff.getByRole('alert')).toHaveText('O fim não pode ser antes do início.');
  await timeOff.getByLabel('Fim — Novo período de folga').fill('2031-01-02');
  await timeOff.getByLabel('Observação — Novo período de folga').fill('Férias de fim de ano');
  await timeOff.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(timeOff.getByRole('listitem')).toContainText(['24/12/2030 a 02/01/2031']);

  await page.reload();
  const again = page.getByRole('dialog', { name: 'Configurações' });
  if ((await again.count()) === 0) await openPanel(page);
  const usersAgain = await openTab(page.getByRole('dialog', { name: 'Configurações' }), 'Usuários');
  await row(usersAgain, name)
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  const weekAgain = usersAgain.getByRole('group', { name: `Jornada de ${name}` });
  await expect(weekAgain).not.toContainText('Ainda não definida');
  await expect(
    weekAgain.getByRole('textbox', { name: 'Carga horária de sexta-feira' }),
  ).toHaveValue('4');
  await expect(weekAgain.getByLabel('Fim do turno de sexta-feira')).toHaveValue('12:00');
  await expect(weekAgain.getByLabel('Início do almoço de sexta-feira')).toHaveValue('');
  await expect(weekAgain.getByRole('textbox', { name: 'Carga horária de sábado' })).toHaveValue(
    '3:30',
  );
  await expect(weekAgain.getByRole('textbox', { name: 'Carga horária de domingo' })).toHaveValue(
    '0',
  );
  const vacation = usersAgain
    .getByRole('region', { name: `Férias e folgas de ${name}` })
    .getByRole('listitem');
  await expect(vacation).toHaveCount(1);
  await expect(vacation).toContainText('24/12/2030 a 02/01/2031');
  await expect(vacation).toContainText('10 dias');
  await expect(vacation).toContainText('Férias de fim de ano');
});

test('the add form, the hint and a person with their schedule pass AA contrast, dark and light', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const panel = await openPanel(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const types = await openTab(panel, 'Tipos');
    await types.getByRole('button', { name: 'Ajuda: Tipos' }).click();
    await expect(types.getByRole('note')).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `hint (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`hint-${theme}`) });
    await page.keyboard.press('Escape');

    const users = await openTab(panel, 'Usuários');
    await page.screenshot({ path: screenshot(`users-closed-${theme}`) });
    await users.getByRole('button', { name: 'Adicionar usuário' }).click();
    await expect.poll(() => lowContrast(page), { message: `add form (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`users-add-${theme}`) });
    await page.keyboard.press('Escape');

    await users
      .getByRole('button', { name: /^Editar / })
      .first()
      .click();
    await expect(users.getByRole('group', { name: /^Jornada de / })).toBeVisible();
    await expect(users.getByRole('region', { name: /^Férias e folgas de / })).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `schedule (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`users-schedule-${theme}`), fullPage: true });
    // Esc goes back from the person to the list first; a second Esc would close the panel.
    await page.keyboard.press('Escape');
    await expect(users.getByRole('group', { name: /^Jornada de / })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Fechar' }).click();
  }
});
