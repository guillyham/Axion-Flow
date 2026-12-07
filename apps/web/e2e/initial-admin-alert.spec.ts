// The top bar's "!" while an install's initial `admin` user is still active (owner request
// 2026-12-07; apps/api/src/initial-admin.ts): an administrator sees it, a click opens
// Configurações › Usuários, and it goes away once that user is deactivated. The specs run one at
// a time, so the user this spec creates is deactivated again before any other spec runs.
import { test, expect } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';

const ALERT = 'Usuário admin não foi deletado ainda!';

test('an active admin user shows a "!" until it is deactivated', async ({ page }) => {
  await logIn(page, seed.userA);
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('button', { name: ALERT })).toHaveCount(0);

  const initial = await postJson<{ id: string }>(page, '/api/v1/users', {
    username: 'admin',
    name: 'Administrador',
    role: 'admin',
    password: 'senha do admin inicial',
  });
  try {
    await page.reload();
    const alert = banner.getByRole('button', { name: ALERT });
    await expect(alert).toHaveText('!');
    await alert.click();
    const settings = page.getByRole('dialog', { name: 'Configurações' });
    await expect(settings.getByRole('tab', { name: 'Usuários', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  } finally {
    const deactivated = await page.request.patch(`/api/v1/users/${initial.id}`, {
      data: { isActive: false },
    });
    expect(deactivated.ok()).toBe(true);
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await expect(banner.getByRole('button', { name: ALERT })).toHaveCount(0);
});
