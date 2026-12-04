// Browser coverage of reviewed city imports; local lookup fixtures keep CI independent of providers.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

// The imported 2036 dates are company holidays, which every person's calendar counts: later specs
// that count a person's holidays (holidays-export) must not find them. Light theme back to dark.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { items } = (await (await page.request.get('/api/v1/holidays')).json()) as {
    items: { id: string; holidayOn: string }[];
  };
  for (const holiday of items.filter((item) => item.holidayOn.startsWith('2036-'))) {
    const removed = await page.request.delete(`/api/v1/holidays/${holiday.id}`);
    expect(removed.ok()).toBe(true);
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  await page.close();
});

test('city search populates a calendar, optional dates stay unchecked and imports persist without duplicates', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.route('**/api/v1/holidays/locations?*', async (route) => {
    expect(new URL(route.request().url()).searchParams.get('state')).toBe('SP');
    await route.fulfill({ json: { items: [{ id: '3550308', name: 'São Paulo' }] } });
  });
  await page.route('**/api/v1/holidays/lookup?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('state')) {
      await route.continue();
      return;
    }
    const year = query.get('year');
    await route.fulfill({
      json: {
        sourceUrl: 'https://feriados.niceatc.api.br/',
        municipalFound: query.has('cityId'),
        items: [
          { name: 'Aniversário da Cidade', holidayOn: `${year}-01-25`, kind: 'municipal' },
          { name: 'Revolução Constitucionalista', holidayOn: `${year}-07-09`, kind: 'state' },
          { name: 'Carnaval', holidayOn: `${year}-02-17`, kind: 'optional' },
        ],
      },
    });
  });
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Feriados', exact: true }).click();
  const company = panel.getByRole('region', { name: 'Feriados da empresa' });
  await company.getByLabel('Ano do calendário').selectOption('2036');
  await company.getByLabel('Mês do calendário').selectOption('0');
  await company.getByRole('combobox', { name: 'Estado', exact: true }).selectOption('SP');
  await company.getByRole('combobox', { name: 'Cidade', exact: true }).fill('sao');
  await company.getByRole('option', { name: 'São Paulo · SP' }).click();
  await expect(company.getByRole('table', { name: 'janeiro 2036' })).toBeVisible();
  expect(
    await company.locator('.holiday-calendar__grid').evaluate((element) => element.clientWidth),
  ).toBeGreaterThan(380);
  await expect(
    company.getByRole('button', { name: '25/01/2036 Aniversário da Cidade' }),
  ).toBeVisible();
  const before = (await (await page.request.get('/api/v1/holidays')).json()).items.length;
  await company.getByText('Revisar datas de 2036', { exact: true }).click();
  await expect(
    company.locator('.holiday-calendar__year-list').getByRole('checkbox', { name: /Carnaval/ }),
  ).not.toBeChecked();
  await expect(company).toContainText('2 datas selecionadas em 2036');
  await company.screenshot({
    path: fileURLToPath(new URL('./screenshots/holiday-calendar-dark.png', import.meta.url)),
  });
  await company.getByRole('button', { name: 'Adicionar selecionados', exact: true }).click();
  await expect(company).toContainText('2 adicionados');
  await expect(
    company.getByRole('button', { name: 'Adicionar selecionados', exact: true }),
  ).toBeDisabled();
  const after = (await (await page.request.get('/api/v1/holidays')).json()).items;
  expect(after).toHaveLength(before + 2);
  expect(after.some((item: { name: string }) => item.name === 'Carnaval')).toBe(false);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Feriados', exact: true }).click();
  await company.getByLabel('Ano do calendário').selectOption('2036');
  await company.getByLabel('Mês do calendário').selectOption('0');
  await expect(
    company.getByRole('button', { name: '25/01/2036 Aniversário da Cidade' }),
  ).toHaveClass(/is-saved/);
  await company.screenshot({
    path: fileURLToPath(new URL('./screenshots/holiday-calendar-light.png', import.meta.url)),
  });
  await page.setViewportSize({ width: 520, height: 900 });
  await expect(company.getByRole('table', { name: 'janeiro 2036' })).toBeVisible();
  expect(
    await company
      .locator('.holiday-calendar')
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: fileURLToPath(new URL('./screenshots/holiday-calendar-mobile.png', import.meta.url)),
  });
  await page.setViewportSize({ width: 360, height: 800 });
  const cityField = await company
    .getByRole('combobox', { name: 'Cidade', exact: true })
    .boundingBox();
  const monthField = await company.getByLabel('Mês do calendário').boundingBox();
  expect(monthField!.y).toBeGreaterThanOrEqual(cityField!.y + cityField!.height);
  expect(
    await company
      .locator('.holiday-calendar')
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: fileURLToPath(new URL('./screenshots/holiday-calendar-small.png', import.meta.url)),
  });
});
