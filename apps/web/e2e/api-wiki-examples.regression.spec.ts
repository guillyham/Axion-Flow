// Portable collection downloads and endpoint examples are generated from the live contract.
import { expect, test } from '@playwright/test';
import { filterReference } from './support/api-wiki.js';
import { logIn, seed, getJson } from './support/session.js';
import type { OpenApiDocument } from '../src/api-wiki/openApi.js';

test('collection download preserves every operation, upload fields and empty auth variables', async ({
  page,
}) => {
  await logIn(page, seed.userB);
  await page.goto('/empresa/api');
  const button = page.getByRole('button', { name: /Exportar coleção/ });
  await expect(button).toBeEnabled();
  const downloadReady = page.waitForEvent('download');
  await button.click();
  const download = await downloadReady;
  expect(download.suggestedFilename()).toBe('project-rr-api.postman_collection.json');
  const stream = await download.createReadStream();
  expect(stream).not.toBeNull();
  let source = '';
  for await (const chunk of stream!) source += String(chunk);
  const collection = JSON.parse(source);
  const requests = collection.item
    .flatMap((folder: { item: { request: any }[] }) => folder.item)
    .map((item: { request: any }) => item.request);
  const document = await getJson<OpenApiDocument>(page, '/api/v1/openapi.json');
  const count = Object.values(document.paths).reduce(
    (total, item) =>
      total +
      Object.keys(item).filter((key) =>
        /^(get|post|put|patch|delete|head|options|trace)$/.test(key),
      ).length,
    0,
  );
  expect(requests).toHaveLength(count);
  expect(collection.variable).toContainEqual(
    expect.objectContaining({ key: 'baseUrl', value: 'http://[sua url]/api/v1' }),
  );
  for (const key of ['appKey', 'userToken', 'apiToken', 'sessionCookie'])
    expect(collection.variable).toContainEqual(expect.objectContaining({ key, value: '' }));
  const upload = requests.find(
    (request: any) =>
      request.method === 'POST' && request.url.raw.endsWith('/tasks/:number/attachments'),
  );
  expect(upload.body.formdata).toContainEqual(
    expect.objectContaining({ key: 'file', type: 'file', src: '' }),
  );
  expect(upload.header.some((header: { key: string }) => header.key === 'Content-Type')).toBe(
    false,
  );
  const session = requests.find((request: any) => request.url.raw.endsWith('/me/api-credentials'));
  expect(session.header).toContainEqual(expect.objectContaining({ key: 'Cookie', disabled: true }));
  expect(session.header.some((header: { key: string }) => header.key === 'App-Key')).toBe(false);
  const login = requests.find((request: any) => request.url.raw.endsWith('/auth/login'));
  expect(login.header.some((header: { key: string }) => header.key === 'App-Key')).toBe(false);
});

test('endpoint cURL examples are copyable and distinguish JSON, uploads and session auth', async ({
  page,
}) => {
  await logIn(page, seed.userB);
  const preferences = await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'light' },
  });
  expect(preferences.ok()).toBe(true);
  await page.goto('/empresa/api');
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => sessionStorage.setItem('copied-call', value) },
    }),
  );
  const reference = page.locator('#api-reference');
  const search = page.getByRole('searchbox', { name: 'Buscar endpoint' });
  await filterReference(reference, 'Recurso', 'Tarefas');
  await filterReference(reference, 'Método HTTP', 'POST');
  const task = page
    .locator('.api-wiki__endpoint')
    .filter({ has: page.locator('summary > code').getByText('/api/v1/tasks', { exact: true }) });
  await task.locator('summary').first().click();
  const call = task.getByRole('region', { name: 'Exemplo de chamada' });
  const curl = call.locator('.api-wiki__example').first();
  await expect(curl.locator('pre')).toContainText('--request POST');
  await expect(curl.locator('pre')).toContainText('http://[sua url]/api/v1/tasks');
  await expect(curl.locator('pre')).toContainText('App-Key: <APP_KEY>');
  await expect(curl.locator('pre')).toContainText('--data-raw');
  await curl.getByRole('button', { name: 'Copiar', exact: true }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('copied-call'))).toBe(
    await curl.locator('pre').textContent(),
  );
  await task.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.screenshot({ path: 'e2e/screenshots/api-wiki-endpoint-light.png' });
  const toDark = page.getByRole('button', { name: /tema escuro/i });
  if (await toDark.isVisible()) await toDark.click();
  await expect(page.getByRole('button', { name: /tema claro/i })).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/api-wiki-endpoint-dark.png' });
  await task.locator('summary').first().click();
  await search.fill('/attachments');
  const upload = page.locator('.api-wiki__endpoint');
  await expect(upload).toHaveCount(1);
  await upload.locator('summary').first().click();
  await expect(
    upload.getByRole('region', { name: 'Exemplo de chamada' }).locator('pre'),
  ).toContainText("--form 'file=@/caminho/arquivo'");
  await search.fill('api-credentials');
  await filterReference(reference, 'Recurso', 'Meu perfil');
  const session = page.locator('.api-wiki__endpoint');
  await session.locator('summary').first().click();
  await expect(
    session.getByRole('region', { name: 'Exemplo de chamada' }).locator('pre').first(),
  ).toContainText('--cookie');
});
