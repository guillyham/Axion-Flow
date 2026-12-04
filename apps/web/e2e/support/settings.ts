// Opening the company's Configurações the way people do: the gear beside the bell in the top bar
// (it left the account menu for Meu perfil, user request 2026-11-29).
import { expect, type Locator, type Page } from '@playwright/test';

/** The top bar's gear; absent for people whose profile gets no settings tab. */
export function companySettingsButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Configurações', exact: true });
}

/** Clicks the gear and answers the open Configurações panel. */
export async function openCompanySettings(page: Page): Promise<Locator> {
  await companySettingsButton(page).click();
  const panel = page.getByRole('dialog', { name: 'Configurações' });
  await expect(panel).toBeVisible();
  return panel;
}
