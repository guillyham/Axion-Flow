// Configurações › Backup › Restaurar backup from the browser (owner, 2026-12-16): the button at the
// right end of the destinations, the key's .txt, the backup's .tar, the check with what will be
// lost, and the whole screen while it runs. A small real backup file is read by the browser; the
// server's side is answered here, since a real restore would erase the data every other spec
// uses (apps/worker/src/restore has the tests that do it). Also AA contrast and screenshots, dark
// and light, in e2e/screenshots/restore-backup/.
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { RestoreStateResponse } from '@rr/shared';
import {
  aBackupFile,
  aTestKey,
  type TestKey,
} from '../src/settings/backups/test-support/aBackupFile.js';
import { lowContrast } from './support/contrast.js';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/restore-backup/${name}.png`, import.meta.url));

/** A restore server in the test's hands: `state` is what it answers next. */
type FakeRestore = { state: RestoreStateResponse; isClosed: boolean; sent: string[] };

const here = {
  people: 34,
  clients: 21,
  projects: 148,
  boards: 6,
  tasks: 12840,
  timeEntries: 98211,
  attachments: 5120,
};

async function withRestoreServer(page: Page): Promise<FakeRestore> {
  const fake: FakeRestore = {
    isClosed: false,
    sent: [],
    state: {
      id: '01JRESTORE0000000000000000',
      phase: 'uploading',
      fileName: 'backup.tar',
      sizeBytes: 1,
      receivedBytes: 0,
      overview: null,
      refusal: null,
      stage: null,
      stages: [],
      percent: null,
      failure: null,
      safetyBackupFileName: null,
    },
  };
  const closed = (route: Route) =>
    route.fulfill({ status: 503, json: { error: { code: 'restoring', message: 'closed' } } });
  await page.route('**/api/v1/company/backups', async (route) => {
    const overview = await (await route.fetch()).json();
    await route.fulfill({ json: { ...overview, canRestore: true } });
  });
  await page.route('**/api/v1/company/backups/restore**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    fake.sent.push(`${request.method()} ${request.postData() ?? ''}`);
    if (request.method() === 'GET') return route.fulfill({ json: { state: fake.state } });
    if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
    if (path.endsWith('/start')) {
      fake.isClosed = true;
      return route.fulfill({ status: 202, json: { token: 'o-token' } });
    }
    return route.fulfill({ json: fake.state });
  });
  await page.route('**/api/v1/company/backups/restore/*/pieces**', async (route) => {
    const request = route.request();
    const offset = Number(new URL(request.url()).searchParams.get('offset'));
    const receivedBytes = offset + (request.postDataBuffer()?.length ?? 0);
    await route.fulfill({ json: { ...fake.state, receivedBytes } });
  });
  // Asked first, being the last one set. Following a restore is answered all the same.
  await page.route('**/api/v1/**', (route) => {
    const isFollowing = route.request().headers()['x-restore-token'] !== undefined;
    return fake.isClosed && !isFollowing ? closed(route) : route.fallback();
  });
  return fake;
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

async function picture(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

const textFile = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
});
const tarFile = async (key: TestKey) => ({
  name: 'axion-flow-backup-2026-12-13.tar',
  mimeType: 'application/x-tar',
  buffer: Buffer.from(await aBackupFile(key.publicKey)),
});

for (const theme of ['dark', 'light'] as const) {
  test(`the four steps of Restaurar backup, ${theme}`, async ({ page }) => {
    const key = await aTestKey();
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const server = await withRestoreServer(page);
    const panel = await openCompanySettings(page);
    await panel.getByRole('tab', { name: 'Backup' }).click();
    const button = panel.getByRole('button', { name: 'Restaurar backup' });
    await expect(button).toBeVisible();

    // At the right end of the destinations' line, level with them.
    const line = (await panel.locator('.backup-destinations').boundingBox())!;
    const place = (await button.boundingBox())!;
    const drive = (await panel.getByRole('button', { name: /^Google Drive/ }).boundingBox())!;
    expect(Math.abs(place.x + place.width - (line.x + line.width))).toBeLessThan(2);
    expect(place.y).toBe(drive.y);
    expect(place.height).toBe(drive.height);
    await picture(page, `tab-${theme}`);

    // 1. The key. Any other text file is refused.
    await button.click();
    const steps = page.getByRole('region', { name: 'Restaurar backup' });
    await steps.locator('input[type=file]').setInputFiles(textFile('notas.txt', 'sem chave'));
    await expect(steps.getByRole('alert')).toContainText('não tem uma chave privada');
    await picture(page, `key-${theme}`);
    await steps
      .locator('input[type=file]')
      .setInputFiles(textFile('axion-flow-backup-key.txt', key.keyFileText));

    // 2. The backup.
    await expect(steps.getByRole('button', { name: 'Escolher o backup (.tar)' })).toBeVisible();
    await picture(page, `file-${theme}`);
    server.state = { ...server.state, phase: 'checking', percent: 45 };
    await steps.locator('input[type=file]').setInputFiles(await tarFile(key));

    // 3. The check, then what will be lost and the choice.
    const bar = steps.getByRole('progressbar', { name: 'Conferindo o arquivo' });
    await expect(bar).toHaveAttribute('aria-valuenow', '45');
    await picture(page, `checking-${theme}`);
    server.state = {
      ...server.state,
      phase: 'ready',
      percent: null,
      overview: {
        createdAt: '2026-12-13T05:30:00.000Z',
        includes: { database: true, files: true },
        inBackup: { ...here, tasks: 12702, timeEntries: 97004 },
        filesInBackup: 5098,
        here,
        makesSafetyBackup: true,
      },
    };
    await expect(steps.getByText('Todos os dados atuais serão apagados')).toBeVisible();
    await expect(steps.getByRole('row', { name: 'Tarefas' })).toContainText('12.70212.840');
    const start = steps.getByRole('button', { name: 'Restaurar', exact: true });
    await expect(start).toBeDisabled();
    await steps.getByLabel('Digite RESTAURAR para confirmar').fill('RESTAURAR');
    await start.scrollIntoViewIfNeeded();
    await picture(page, `confirm-${theme}`);
    await page.locator('.backup-screen__top').scrollIntoViewIfNeeded();
    await picture(page, `overview-${theme}`);

    // 4. The restore: the whole screen, over Configurações, which is still open behind it.
    server.state = {
      ...server.state,
      phase: 'running',
      stages: ['safety_backup', 'files', 'database', 'finishing'],
      stage: 'files',
      percent: 37,
      safetyBackupFileName: 'axion-flow-backup-2026-12-16T140000Z.tar',
    };
    await start.click();
    await expect(page.getByRole('heading', { name: 'Restaurando o backup' })).toBeVisible();
    const stage = page.getByRole('progressbar', { name: 'Arquivos enviados' });
    await expect(stage).toHaveAttribute('aria-valuenow', '37');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(stage).toBeVisible();
    await page.waitForTimeout(2200);
    await picture(page, `running-${theme}`);

    // Reloading goes on following it.
    await page.reload();
    await expect(stage).toBeVisible();

    server.state = { ...server.state, phase: 'failed', failure: 'database_failed', stage: null };
    await expect(page.getByText('continuam como antes')).toBeVisible();
    await picture(page, `failed-${theme}`);
    server.state = { ...server.state, phase: 'succeeded', failure: null };
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Backup restaurado' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abrindo o sistema…' })).toBeDisabled();
    server.isClosed = false;
    const enter = page.getByRole('button', { name: 'Entrar' });
    await expect(enter).toBeEnabled();
    await picture(page, `succeeded-${theme}`);
    await enter.click();
    await expect(page.getByRole('banner')).toBeVisible();

    // The private key was read here and sent nowhere.
    expect(server.sent.join('\n')).toContain('database.dump.age');
    expect(server.sent.join('\n')).not.toContain(key.identity);
  });
}

test('everyone else waits, and goes on where they were when nothing changed', async ({ page }) => {
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  const server = await withRestoreServer(page);
  const address = page.url();
  const panel = await openCompanySettings(page);
  server.isClosed = true;
  await panel.getByRole('tab', { name: 'Backup' }).click();

  await expect(page.getByRole('heading', { name: 'Restaurando um backup' })).toBeVisible();
  await picture(page, 'waiting-dark');

  // Opened for the first time while it goes: the same screen, not an error.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Restaurando um backup' })).toBeVisible();

  server.isClosed = false;
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Restaurando um backup' })).toHaveCount(0);
  expect(page.url()).toBe(address);
});
