// The wiki is available to every signed-in person and reads the current server contract.
import { expect, test, type Page } from '@playwright/test';
import { filterReference } from './support/api-wiki.js';
import { pickerField } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

async function openWiki(page: Page) {
  await logIn(page, seed.userB);
  await page.goto('/empresa/api');
  await expect(page.getByRole('heading', { name: 'Wiki da API', exact: true })).toBeVisible();
}

test('Empresa ends with the API wiki and opens it for a member', async ({ page }) => {
  await logIn(page, seed.userB);
  const empresa = page.getByRole('button', { name: 'Empresa', exact: true });
  await empresa.click();
  const menu = page.getByRole('menu', { name: 'Empresa', exact: true });
  await expect(menu.getByRole('menuitem').last()).toHaveText('API');
  await menu.getByRole('menuitem', { name: 'API', exact: true }).click();
  await expect(page).toHaveURL(/\/empresa\/api$/);
  await expect(empresa).toHaveClass(/topbar__link--current/);
  await expect(page.getByRole('heading', { name: 'Wiki da API', exact: true })).toBeVisible();
  await expect(page.locator('#api-start pre')).toHaveText('http://[sua url]/api/v1');
  await expect(page.locator('#api-authentication pre').first()).toContainText(
    'http://[sua url]/api/v1/tasks?limit=10',
  );
  await expect(page.locator('#api-authentication pre').first()).toContainText('App-Key: <APP_KEY>');
  await expect(page.getByRole('link', { name: 'OpenAPI (JSON)' })).toHaveAttribute(
    'href',
    '/api/v1/openapi.json',
  );
  const swagger = page.getByRole('link', { name: 'Explorar no Swagger' });
  const response = await page.request.get((await swagger.getAttribute('href'))!);
  expect(response.ok()).toBe(true);
  await expect(page.getByRole('navigation', { name: 'Seções da Wiki da API' })).toBeVisible();
});

test('reference filters preserve real request, parameter and response schemas', async ({
  page,
}) => {
  await openWiki(page);
  const reference = page.getByRole('region', { name: 'Referência dos endpoints', exact: true });
  await expect.poll(() => reference.locator('.api-wiki__endpoint').count()).toBeGreaterThan(100);
  const search = page.getByRole('searchbox', { name: 'Buscar endpoint' });
  await filterReference(reference, 'Recurso', 'Saúde do serviço');
  await filterReference(reference, 'Método HTTP', 'GET');
  const health = reference.locator('.api-wiki__endpoint');
  await expect(health).toHaveCount(1);
  await health.locator('summary').first().click();
  await expect(health).toContainText('Endpoint público: não exige autenticação.');

  await filterReference(reference, 'Recurso', 'Tarefas');
  await search.fill('/api/v1/tasks');
  const tasks = reference.locator('.api-wiki__endpoint').filter({
    has: page.locator('summary > code').getByText('/api/v1/tasks', { exact: true }),
  });
  await tasks.locator('summary').first().click();
  const limit = tasks
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: 'limit', exact: true }) });
  await expect(limit).toContainText('query');
  await limit.locator('summary').click();
  await expect(limit.locator('pre')).toContainText('"maximum": 100');
  await tasks.locator('.api-wiki__response summary').filter({ hasText: /^200/ }).click();
  await expect(tasks.locator('.api-wiki__response[open] .api-wiki__example pre')).toContainText(
    '"nextCursor"',
  );
  await filterReference(reference, 'Método HTTP', 'POST');
  await tasks.locator('summary').first().click();
  await expect(
    tasks
      .getByRole('region', { name: 'Corpo da requisição' })
      .getByRole('rowheader', { name: 'boardId', exact: true }),
  ).toBeVisible();
  await expect(
    tasks
      .getByRole('region', { name: 'Corpo da requisição' })
      .getByRole('rowheader', { name: 'title', exact: true }),
  ).toBeVisible();
  await search.fill('this-endpoint-does-not-exist');
  await expect(reference).toContainText('Nenhum endpoint encontrado.');
  await page.getByRole('button', { name: 'Limpar busca' }).click();
  await expect(pickerField(reference, 'Recurso')).toHaveText('Todos os recursos');
  await expect(pickerField(reference, 'Método HTTP')).toHaveText('Todos os métodos');
  await expect.poll(() => reference.locator('.api-wiki__endpoint').count()).toBeGreaterThan(100);
});

test('failed reference loading keeps the guide and offers a working retry', async ({ page }) => {
  await logIn(page, seed.userB);
  await page.route('**/api/v1/openapi.json', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'unavailable', message: 'Unavailable' } }),
    }),
  );
  await page.goto('/empresa/api');
  const alert = page
    .getByRole('alert')
    .filter({ hasText: 'Não foi possível carregar a referência' });
  await expect(alert).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Autenticação', exact: true })).toBeVisible();
  await page.unroute('**/api/v1/openapi.json');
  await alert.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(alert).toHaveCount(0);
  await expect.poll(() => page.locator('.api-wiki__endpoint').count()).toBeGreaterThan(100);
});

test('guide examples copy placeholders and recover from clipboard failure', async ({ page }) => {
  await openWiki(page);
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          window.sessionStorage.setItem('copied-example', value);
        },
      },
    }),
  );
  await page.locator('#api-start').getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect(page.locator('#api-start').getByRole('status')).toHaveText('Copiado.');
  expect(await page.evaluate(() => window.sessionStorage.getItem('copied-example'))).toBe(
    'http://[sua url]/api/v1',
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
  );
  await page.locator('#api-start').getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect(page.locator('#api-start').getByRole('status')).toContainText(
    'Não foi possível copiar.',
  );
});

test('wiki follows both themes and fits a narrow viewport', async ({ page }) => {
  await openWiki(page);
  const preferences = await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'light' },
  });
  expect(preferences.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: /tema escuro/i })).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/api-wiki-light.png' });
  await page.getByRole('button', { name: /tema escuro/i }).click();
  await expect(page.getByRole('button', { name: /tema claro/i })).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/api-wiki-dark.png' });
  await page.setViewportSize({ width: 600, height: 900 });
  await page
    .getByRole('navigation', { name: 'Seções da Wiki da API' })
    .getByRole('link', { name: 'Referência dos endpoints' })
    .click();
  await filterReference(page.locator('#api-reference'), 'Recurso', 'Tarefas');
  await expect.poll(() => page.locator('.api-wiki__endpoint').count()).toBeGreaterThan(0);
  await page.locator('.api-wiki__endpoint summary').first().click();
  const panel = page.locator('#api-reference');
  const bounds = (await panel.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(600);
  expect(
    await page
      .locator('.api-wiki')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: 'e2e/screenshots/api-wiki-narrow.png' });
});
