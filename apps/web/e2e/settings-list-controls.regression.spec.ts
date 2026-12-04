// Configuration screens expose list options directly, without the global filter sidebar.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

test('configuration tabs have no filter sidebar and keep their list controls visible', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const settings = await openCompanySettings(page);
  for (const name of [
    'Tipos',
    'Projetos',
    'Clientes',
    'Tags',
    'Equipes',
    'Usuários',
    'Perfis',
    'E-mail',
    'Erros',
  ]) {
    await settings.getByRole('tab', { name, exact: true }).click();
    const tab = settings.getByRole('tabpanel');
    if (!['Perfis', 'E-mail', 'Erros'].includes(name)) {
      await expect(tab.locator('.settings-list__toolbar').getByRole('searchbox')).toBeVisible();
    }
    if (name === 'Erros') {
      await expect(tab.locator('.settings-list__toolbar').getByRole('combobox')).toHaveCount(2);
    }
    await expect(tab.getByRole('complementary')).toHaveCount(0);
    await expect(tab.getByRole('searchbox', { name: 'Buscar campo' })).toHaveCount(0);
  }
});

test('archived projects can be shown and searched directly from the list toolbar', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Opções de configuração',
  });
  await postJson(page, '/api/v1/projects', { name: 'Projeto atual opções', clientId: client.id });
  const archived = await postJson<{ id: string }>(page, '/api/v1/projects', {
    name: 'Projeto arquivado opções',
    clientId: client.id,
  });
  expect(
    (
      await page.request.patch(`/api/v1/projects/${archived.id}`, { data: { isClosed: true } })
    ).ok(),
  ).toBe(true);
  const settings = await openCompanySettings(page);
  await settings.getByRole('tab', { name: 'Projetos', exact: true }).click();
  const tab = settings.getByRole('tabpanel');
  const toolbar = tab.locator('.settings-list__toolbar');
  await toolbar.getByRole('searchbox').fill('opcoes');
  const archivedRow = tab.getByRole('listitem').filter({ hasText: 'Projeto arquivado opções' });
  await expect(archivedRow).toHaveCount(0);
  await toolbar.getByRole('switch', { name: /Mostrar arquivados/ }).check();
  await expect(archivedRow).toBeVisible();
  await toolbar.getByRole('searchbox').fill('ARQUIVADO');
  await expect(tab.getByRole('listitem')).toHaveCount(1);
  await page.screenshot({ path: 'e2e/screenshots/settings-inline-options.png', fullPage: true });
  await toolbar.getByRole('switch', { name: /Mostrar arquivados/ }).uncheck();
  await expect(tab.getByRole('listitem')).toHaveCount(0);
});
