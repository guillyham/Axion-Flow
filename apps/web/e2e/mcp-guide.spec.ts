// The MCP guide contains placeholders only and remains readable in both themes.
import { expect, test } from '@playwright/test';
import { logIn, seed } from './support/session.js';
test('the API wiki explains bot MCP setup for Claude and Codex', async ({ page }) => {
  await logIn(page, seed.userB);
  await page.goto('/empresa/api');
  await page.getByRole('link', { name: 'MCP: Claude e Codex', exact: true }).click();
  const guide = page.locator('#api-mcp');
  await expect(
    guide.getByRole('heading', { name: 'MCP: Claude e Codex', exact: true }),
  ).toBeVisible();
  await expect(guide).toContainText('env_http_headers');
  await expect(guide).toContainText('RR_MCP_USER_TOKEN');
  await expect(guide).toContainText('search_tasks');
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await guide
      .getByRole('heading', { name: 'MCP: Claude e Codex', exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `e2e/screenshots/mcp/${theme}.png` });
    await guide
      .locator('p')
      .last()
      .evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await expect(guide.getByText('list_people', { exact: true })).toBeInViewport();
    await page.screenshot({ path: `e2e/screenshots/mcp/${theme}-tools.png` });
  }
});
