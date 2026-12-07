// Regression (owner report, 2026-12-03): in a person's editor, a Férias e folgas period could be
// neither removed nor edited: Remover and the row's Salvar did nothing. Both save at once, on
// their own, and survive a reload.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createPerson, logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

/** `day` of this month, as the API takes it (YYYY-MM-DD). */
function monthDay(day: number): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  return `${today.getFullYear()}-${month}-${String(day).padStart(2, '0')}`;
}

/** As the list shows a day: DD/MM/YYYY. */
const shown = (isoDay: string) => isoDay.split('-').reverse().join('/');

async function openPerson(page: Page, name: string): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários' }).click();
  const tab = panel.getByRole('tabpanel', { name: 'Usuários' });
  await tab
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: `Editar ${name}` })
    .click();
  return tab.getByRole('region', { name: `Férias e folgas de ${name}` });
}

test('a Férias e folgas period is edited and removed from the person editor', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const name = `Folga e2e ${suffix}`;
  await logIn(page, seed.userA);
  const person = await createPerson<{ id: string }>(page, {
    username: `folga-e2e-${suffix}`,
    name,
    role: 'member',
  });
  await postJson(page, `/api/v1/users/${person.id}/time-off`, {
    // A period already under way, as the owner's was (today is inside it).
    startsOn: monthDay(1),
    endsOn: monthDay(28),
    note: null,
  });

  const timeOff = await openPerson(page, name);
  const period = timeOff.getByRole('listitem');
  await expect(period).toContainText(`${shown(monthDay(1))} a ${shown(monthDay(28))}`);

  // Editar: a new end, saved at once.
  await period.getByRole('button', { name: /^Editar / }).click();
  await timeOff.getByLabel(/^Fim — /).fill(monthDay(20));
  await timeOff.getByRole('button', { name: /^Salvar Período/ }).click();
  await expect(period).toContainText(`${shown(monthDay(1))} a ${shown(monthDay(20))}`);

  // Remover: gone at once, and still gone after a reload.
  await period.getByRole('button', { name: /^Remover / }).click();
  await expect(timeOff.getByRole('listitem')).toHaveCount(0);
  await page.reload();
  const again = await openPerson(page, name);
  await expect(again).toContainText('Nenhuma férias ou folga marcada.');
});
