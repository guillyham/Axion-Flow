// Equipes opens with every team folded, only its bar; these open the lists a spec looks at. The
// page remembers an opened team, so opening it again after a reload does nothing.
import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the list of one team's `section` (its region), unless it is open already. */
export async function openTeam(section: Locator): Promise<void> {
  const toggle = section.locator('.team-overview__toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Goes to Equipes and opens every team's list. */
export async function openEquipesUnfolded(page: Page): Promise<void> {
  await page.goto('/equipes');
  const sections = page.locator('section.team-overview');
  await expect(sections.first()).toBeVisible();
  for (const section of await sections.all()) await openTeam(section);
}
