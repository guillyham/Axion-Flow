// Regeneration is immediate and independent of the profile's Save/Cancel form. Since the owner's
// request of 2026-12-03 it asks first, in place, because the old pair stops working at once.
import { test, expect, type Locator } from '@playwright/test';
import { logIn, seed } from './support/session.js';

/** Both values of Meu perfil › API, shown. */
async function shownPair(api: Locator) {
  for (const name of ['App Key', 'Token do usuário']) {
    const show = api.getByRole('button', { name: `Mostrar ${name}` });
    if (await show.isVisible()) await show.click();
  }
  const appKey = api.getByLabel('App Key', { exact: true });
  const userToken = api.getByLabel('Token do usuário', { exact: true });
  await expect(appKey).not.toHaveValue('');
  await expect(userToken).not.toHaveValue('');
  return { appKey: await appKey.inputValue(), userToken: await userToken.inputValue() };
}

test('a person regenerates credentials after confirming, and the profile shows the persisted replacement without Save', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const open = async () => {
    await page.getByRole('button', { name: 'Menu da sua conta', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Meu perfil', exact: true }).click();
    const profile = page.getByRole('dialog', { name: 'Meu perfil', exact: true });
    await profile.getByRole('tab', { name: 'API', exact: true }).click();
    return { profile, api: profile.getByRole('tabpanel', { name: 'API', exact: true }) };
  };
  let { profile, api } = await open();
  const old = await shownPair(api);

  // Cancelar keeps the pair.
  await api.getByRole('button', { name: 'Gerar novas credenciais', exact: true }).click();
  await expect(api).toContainText('As credenciais atuais param de funcionar na hora.');
  await api.getByRole('button', { name: 'Cancelar', exact: true }).click();
  expect(await shownPair(api)).toEqual(old);

  await api.getByRole('button', { name: 'Gerar novas credenciais', exact: true }).click();
  await api.getByRole('button', { name: 'Gerar novas', exact: true }).click();
  await expect(api.getByRole('status')).toContainText('As anteriores deixaram de funcionar');
  await expect(api.getByLabel('App Key', { exact: true })).not.toHaveValue(old.appKey);
  const fresh = await shownPair(api);
  expect(fresh.appKey).not.toBe(old.appKey);
  expect(fresh.userToken).not.toBe(old.userToken);
  const authenticate = (pair: typeof old) =>
    page.request.get('/api/v1/auth/me', {
      headers: { 'App-Key': pair.appKey, 'User-Token': pair.userToken },
    });
  expect((await authenticate(old)).status()).toBe(401);
  expect((await authenticate(fresh)).status()).toBe(200);
  await profile.getByRole('button', { name: 'Fechar', exact: true }).click();

  ({ profile, api } = await open());
  expect(await shownPair(api)).toEqual(fresh);
});
