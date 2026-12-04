// On/off options are switches, not checkboxes (owner request 2026-12-03: "toggles are much
// cleaner"). The owner's example, Quadros › Mostrar bloqueados: a switch named by its text that a
// click or Space turns on and off. In the light theme its track has a visible edge. Choosing items
// from a list stays a checkbox. Screenshots at 1440×900 in e2e/screenshots/toggles/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '../src/theme/contrast.js';
import { setTheme } from './support/prototype-task.js';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/toggles/${name}.png`, import.meta.url));

/** #rrggbb of a computed colour. */
function hex(colour: string): string {
  const [r, g, b] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  const part = (n: number | undefined) =>
    Math.round(n ?? 0)
      .toString(16)
      .padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** The track's edge colour (its inset ring) and the colour of the page behind it. */
async function trackLook(toggle: Locator): Promise<{ edge: string; page: string }> {
  return toggle.evaluate((input) => {
    const track = input.nextElementSibling!;
    const ring = getComputedStyle(track).boxShadow.match(/rgba?\([^)]*\)/)?.[0] ?? 'none';
    let behind: Element | null = track.parentElement;
    let background = 'rgba(0, 0, 0, 0)';
    while (behind && /rgba\(.*, 0\)$/.test(background)) {
      background = getComputedStyle(behind).backgroundColor;
      behind = behind.parentElement;
    }
    return { edge: ring, page: background };
  });
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

async function showLocked(page: Page): Promise<Locator> {
  await page.goto('/boards');
  const toggle = page.getByRole('switch', { name: 'Mostrar bloqueados' });
  await expect(toggle).toBeVisible();
  return toggle;
}

test('Mostrar bloqueados is a switch that a click on its text or Space turns on and off', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const toggle = await showLocked(page);
  await expect(page.getByRole('checkbox', { name: 'Mostrar bloqueados' })).toHaveCount(0);

  // It sits on the title's line, just right of "Quadros" (owner request 2026-12-03).
  const title = (await page.getByRole('heading', { name: 'Quadros', level: 1 }).boundingBox())!;
  const place = (await toggle.locator('..').boundingBox())!;
  expect(place.x).toBeGreaterThan(title.x + title.width);
  expect(place.x).toBeLessThan(title.x + title.width + 48);
  expect(Math.abs(place.y + place.height / 2 - (title.y + title.height / 2))).toBeLessThan(4);

  await page.getByText('Mostrar bloqueados', { exact: true }).click();
  await expect(toggle).toBeChecked();

  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
});

test('in the light theme the switch track has a visible edge', async ({ page }) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'light');
  const toggle = await showLocked(page);

  const look = await trackLook(toggle);

  expect(look.edge).not.toBe('none');
  expect(contrastRatio(hex(look.edge), hex(look.page))).toBeGreaterThanOrEqual(3);

  // Turned on, the track takes the "on" colour; the knob moving alone is not enough.
  const trackColour = () =>
    toggle.evaluate((input) => getComputedStyle(input.nextElementSibling!).backgroundColor);
  const offColour = await trackColour();
  await toggle.check();
  expect(await trackColour()).not.toBe(offColour);
});

for (const theme of ['dark', 'light'] as const) {
  test(`switches look alike across screens (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const toggle = await showLocked(page);
    await page.screenshot({ path: screenshot(`quadros-off-${theme}`), clip: clipTop() });
    await toggle.check();
    await page.screenshot({ path: screenshot(`quadros-on-${theme}`), clip: clipTop() });
    await toggle.uncheck();

    const settings = await openCompanySettings(page);
    await settings.getByRole('tab', { name: 'E-mail' }).click();
    await expect(settings.getByRole('switch', { name: /^Ativado/ })).toBeVisible();
    await page.screenshot({ path: screenshot(`settings-${theme}`) });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Novo quadro' }).click();
    const form = page.getByRole('dialog', { name: 'Novo quadro' });
    await form.getByRole('switch', { name: 'Este quadro é um sprint', exact: true }).check();
    await page.screenshot({ path: screenshot(`new-board-sprint-${theme}`) });
  });
}

function clipTop() {
  return { x: 0, y: 90, width: 720, height: 220 };
}
