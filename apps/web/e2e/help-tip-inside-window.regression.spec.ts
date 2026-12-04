// The owner saw the (?) help beside Relatórios' Criar novo cut off at the window's right edge
// (2026-12-04): the bubble was centred under the (?) whatever the room. It must stay inside the
// window, whole, wherever its (?) sits. Runs on the isolated e2e server.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';

for (const width of [1440, 900]) {
  test(`the help beside Criar novo stays inside a ${width}-pixel window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await logIn(page, seed.userA);
    await page.goto('/relatorios');

    await page.getByRole('button', { name: /^Ajuda/ }).hover();
    const bubble = page.getByRole('tooltip');
    await expect(bubble).toBeVisible();
    const box = (await bubble.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
  });
}
