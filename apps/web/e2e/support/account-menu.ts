// The account menu (the avatar at the right of the top bar). Since 2026-12-11 the theme button and
// "?" (keyboard shortcuts) sit at the end of its name row, where the owner moved them from the bar
// to make room for Tarefas recentes, so a test switches the theme or opens the help through it.
import { expect, type Locator, type Page } from '@playwright/test';

export function accountMenuButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Menu da sua conta', exact: true });
}

export function accountMenu(page: Page): Locator {
  return page.getByRole('menu', { name: 'Menu da sua conta', exact: true });
}

/** Opens the account menu, unless it is open already. */
export async function openAccountMenu(page: Page): Promise<Locator> {
  const menu = accountMenu(page);
  if (!(await menu.isVisible())) await accountMenuButton(page).click();
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Switches to `theme` through the account menu (nothing to do when it is on already), and closes
 * the menu again with a click on the avatar, which leaves the page as it was (Esc could close
 * something of the page too).
 */
export async function switchTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const html = page.locator('html');
  if ((await html.getAttribute('data-theme')) === theme) return;
  const menu = await openAccountMenu(page);
  const name = theme === 'light' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro';
  await menu.getByRole('menuitem', { name, exact: true }).click();
  await expect(html).toHaveAttribute('data-theme', theme);
  await accountMenuButton(page).click();
  await expect(menu).toBeHidden();
}

/** Opens Atalhos de teclado with the account menu's "?". */
export async function openShortcutHelpFromMenu(page: Page): Promise<Locator> {
  const menu = await openAccountMenu(page);
  await menu.getByRole('menuitem', { name: 'Abrir atalhos de teclado', exact: true }).click();
  const help = page.getByRole('dialog', { name: 'Atalhos de teclado', exact: true });
  await expect(help).toBeVisible();
  return help;
}
