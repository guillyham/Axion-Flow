// Advanced filters start collapsed outside the board; quick toolbar controls need no expansion.
import { expect, type Locator, type Page } from '@playwright/test';

export async function openFilters(scope: Page | Locator): Promise<Locator> {
  await expect(scope.locator('.task-list-layout')).toBeVisible();
  const expand = scope.getByRole('button', { name: /^Expandir filtros/ });
  if (await expand.isVisible()) await expand.click();
  return scope.getByRole('complementary', { name: 'Filtros', exact: true });
}
