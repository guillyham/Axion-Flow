// Bug (owner, 2026-12-09): with a person open in Configurações › Usuários ("‹ Usuários / Editar
// <nome>"), the panel's × was gone. The editor's top bar sticks to the top of the scrolling body
// above everything else in it, and it painted over the ×, which sits in the panel's top-right
// corner. The × must be there and work, in the same place as on the list. Like the other settings
// screens, closing with unsaved edits does not ask: the edits are dropped.
import { expect, test } from '@playwright/test';
import { postJson, logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

test('the × closes Configurações from a person being edited, dropping unsaved edits', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Olga Fechar ${suffix}`;
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/users', {
    username: `olga-fechar-${suffix}`,
    name,
    role: 'member',
    password: 'uma-senha-longa-e2e',
  });
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários' }).click();
  const close = panel.getByRole('button', { name: 'Fechar', exact: true });
  const onTheList = await close.boundingBox();

  await panel.getByRole('button', { name: `Editar ${name}` }).click();
  const editor = page.getByRole('region', { name: `Editar ${name}`, exact: true });
  await editor.getByRole('textbox', { name: `Nome de ${name}` }).fill(`${name} mudado`);

  // Same corner as on the list, and on top: Playwright refuses to click what something covers.
  expect(await close.boundingBox()).toEqual(onTheList);
  await close.click();
  await expect(panel).toBeHidden();

  const again = await openCompanySettings(page);
  await again.getByRole('tab', { name: 'Usuários' }).click();
  await expect(again.getByRole('button', { name: `Editar ${name}`, exact: true })).toBeVisible();
  await expect(again.getByText(`${name} mudado`)).toHaveCount(0);
});
