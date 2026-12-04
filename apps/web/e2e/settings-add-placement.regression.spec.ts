// New-record fields stay below the quick search, in the list area, across configuration tabs.
import { expect, test } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

for (const theme of ['light', 'dark'] as const) {
  test(`new settings entries open below the quick search (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: theme === 'light' ? 1280 : 1024, height: 768 });
    await logIn(page, seed.userA);
    expect((await page.request.patch('/api/v1/me/preferences', { data: { theme } })).ok()).toBe(
      true,
    );
    await postJson(page, '/api/v1/clients', { name: `Cliente para novos cadastros ${theme}` });
    await page.reload();
    const settings = await openCompanySettings(page);
    for (const [tabName, addLabel, formName] of [
      ['Tipos', 'Adicionar tipo', 'Novo tipo'],
      ['Projetos', 'Adicionar projeto', 'Novo projeto'],
      ['Clientes', 'Adicionar cliente', 'Novo cliente'],
      ['Tags', 'Adicionar tag', 'Nova tag'],
      ['Equipes', 'Adicionar equipe', 'Nova equipe'],
    ] as const) {
      await settings.getByRole('tab', { name: tabName, exact: true }).click();
      const tab = settings.getByRole('tabpanel');
      const search = tab.getByRole('searchbox');
      await search.fill('busca preservada');
      const add = tab.getByRole('button', { name: addLabel, exact: true });
      await add.click();
      const form = tab.getByRole('form', { name: formName, exact: true });
      await expect(form).toBeVisible();
      await expect(tab.locator('.settings-section__header form')).toHaveCount(0);
      const searchBox = await search.boundingBox();
      const formBox = await form.boundingBox();
      expect(formBox!.y, tabName).toBeGreaterThan(searchBox!.y + searchBox!.height);
      await expect(form.locator('input').first()).toBeFocused();
      if (tabName === 'Tags')
        await page.screenshot({ path: `e2e/screenshots/settings-add-below-search-${theme}.png` });
      await form.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await expect(form).toHaveCount(0);
      await expect(search).toHaveValue('busca preservada');
      await expect(add).toBeFocused();
    }
  });
}
