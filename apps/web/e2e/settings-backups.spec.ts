// Configurações › Backup from the browser (backups design, owner's layout 2026-12-13), in a company
// of its own (seed.backups, support/backups.ts) whose backups start switched off:
// - the top bar's "!" says so and opens the tab;
// - Trocar chave › Gerar chave hands the private key over as axion-flow-backup-key.txt, Salvar waits
//   for "Guardei a chave…", and only the public key goes to the server;
// - Ligado + Salvar puts the "!" away; Fazer backup agora shows "Backup na fila…". The e2e
//   server runs no backup worker, so it stays queued (the worker has tests of its own);
// - the backup seeded with a real file is listed, Baixar downloads that very .tar, and Excluir asks
//   first, says it leaves this server only, and then the row is gone;
// - a Membro and a Gestor get no Backup tab, and the server answers them 404;
// - in a company whose settings were made on another server (a restored database, ruling R21) the
//   "!" and the tab say backups are paused, and Ativar backups neste servidor asks first.
// Also AA contrast and screenshots, dark and light, in e2e/screenshots/settings-backups/ for the
// side-by-side check (taken while the seeded backup is still listed).
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, seed } from './support/session.js';
import { companySettingsButton, openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/settings-backups/${name}.png`, import.meta.url));

test.describe.configure({ mode: 'serial' });

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.backups.admin);
  await setTheme(page, 'dark');
  await page.close();
});

async function openBackupTab(page: Page): Promise<Locator> {
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Backup' }).click();
  return panel.getByRole('tabpanel', { name: 'Backup' });
}

/** The saved bytes of what clicking `target` downloads, and the name the browser saved it under. */
async function download(page: Page, target: Locator): Promise<{ name: string; bytes: Buffer }> {
  const [saved] = await Promise.all([page.waitForEvent('download'), target.click()]);
  return { name: saved.suggestedFilename(), bytes: await readFile((await saved.path())!) };
}

const destination = (tab: Locator, name: string) =>
  tab.locator('.backup-destination').filter({ hasText: new RegExp(`^${name}`) });

test('the "!" opens Backup; a key made in the browser is saved, and Fazer backup agora queues one', async ({
  page,
}) => {
  await logIn(page, seed.backups.admin);
  const alert = page.getByRole('banner').getByRole('button', {
    name: 'Os backups não estão configurados!',
  });
  await expect(alert).toBeVisible();
  await alert.click();
  const tab = page.getByRole('dialog', { name: 'Configurações' }).getByRole('tabpanel', {
    name: 'Backup',
  });
  await expect(tab).toBeVisible();

  // The destinations: this server always green, S3 and SFTP not set up, Google Drive later.
  await expect(destination(tab, 'Este servidor')).toHaveAttribute('data-state', 'on');
  await expect(destination(tab, 'S3')).toHaveAttribute('data-state', 'none');
  await expect(destination(tab, 'SFTP')).toHaveAttribute('data-state', 'none');
  await expect(destination(tab, 'Google Drive')).toBeDisabled();
  await expect(destination(tab, 'Google Drive')).toContainText('Em breve');

  const settingsBodies: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/company/backups/settings')) {
      settingsBodies.push(request.postData() ?? '');
    }
  });

  await tab.getByRole('button', { name: 'Trocar chave' }).click();
  const keyStep = page.getByRole('region', { name: 'Chave de criptografia' });
  await expect(keyStep).toContainText('continuam precisando da chave antiga');
  const keyFile = await download(page, keyStep.getByRole('button', { name: 'Gerar chave' }));
  expect(keyFile.name).toBe('axion-flow-backup-key.txt');
  const keyText = keyFile.bytes.toString('utf8');
  expect(keyText).toMatch(/^# created: /);
  const publicKey = keyText.match(/^# public key: (age1[a-z0-9]+)$/m)![1]!;
  expect(keyText).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/m);
  await expect(keyStep).toContainText('Sem este arquivo nenhum backup pode ser aberto');
  await expect(keyStep.getByRole('button', { name: 'Salvar' })).toBeDisabled();

  await keyStep.getByLabel('Guardei a chave privada em um lugar seguro').check();
  await keyStep.getByRole('button', { name: 'Salvar' }).click();

  await expect(tab.getByText(`${publicKey.slice(0, 8)}…${publicKey.slice(-5)}`)).toBeVisible();
  expect(settingsBodies).toHaveLength(1);
  expect(settingsBodies[0]).toContain(publicKey);
  expect(settingsBodies[0]).not.toContain('AGE-SECRET-KEY');

  // Ligado: backups on, and the "!" goes away.
  await tab.getByRole('switch', { name: 'Ligado' }).check();
  await tab.getByRole('button', { name: 'Salvar' }).click();
  await expect(tab.getByText('Configurações de backup salvas.')).toBeVisible();
  await expect(alert).toHaveCount(0);

  await tab.getByRole('button', { name: 'Fazer backup agora' }).click();
  await expect(tab.locator('.backup-status__going')).toHaveText('Backup na fila…');
  // Último backup stays the last finished one: the seeded backup, ok.
  await expect(tab.locator('.backup-status__line')).toContainText('ok');
  await expect(tab.getByRole('button', { name: 'Fazendo backup…' })).toBeDisabled();
});

test('the Backup tab passes AA contrast, dark and light', async ({ page }) => {
  await logIn(page, seed.backups.admin);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const tab = await openBackupTab(page);
    await expect(tab.locator('.backup-status__going')).toHaveText('Backup na fila…');
    await expect.poll(() => lowContrast(page), { message: `tab (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`tab-${theme}`) });
    await tab.locator('.backup-status').screenshot({ path: screenshot(`status-queued-${theme}`) });

    await destination(tab, 'S3').click();
    await expect(page.getByRole('region', { name: 'S3', exact: true })).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `s3 (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`s3-${theme}`) });
    await page.getByRole('button', { name: 'Voltar para Backup' }).click();

    // A pair made here and not saved: the warning and "Guardei a chave…" as the owner sees them.
    await tab.getByRole('button', { name: 'Trocar chave' }).click();
    const keyStep = page.getByRole('region', { name: 'Chave de criptografia' });
    await download(page, keyStep.getByRole('button', { name: 'Gerar chave' }));
    await expect(keyStep.getByText('Guarde a chave privada')).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `key (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`key-${theme}`) });
    await page.getByRole('button', { name: 'Voltar para Backup' }).click();
    await page.keyboard.press('Escape');
  }
});

// Owner, 2026-12-16: nine minutes with nothing moving looked stuck. No worker runs here, so the
// running backup is the server's own answer with its progress filled in.
test('a running backup shows how far it has got, dark and light', async ({ page }) => {
  await logIn(page, seed.backups.admin);
  let progress: object = {
    stage: 'files',
    stageNumber: 2,
    stageCount: 3,
    writtenBytes: 1.1 * 1024 ** 3,
    expectedBytes: 1.5 * 1024 ** 3,
    percent: 62,
  };
  await page.route('**/api/v1/company/backups', async (route) => {
    const overview = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...overview, lastRun: { ...overview.lastRun, status: 'running' }, progress },
    });
  });
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    const tab = await openBackupTab(page);
    const bar = tab.getByRole('progressbar', { name: 'Andamento do backup' });
    await expect(bar).toHaveAttribute('aria-valuenow', '62');
    // Painted, not only said: the first version named a colour the theme does not have.
    const painted = await bar.locator('.backup-progress__fill').evaluate((fill) => ({
      color: getComputedStyle(fill).backgroundColor,
      share: fill.getBoundingClientRect().width / fill.parentElement!.clientWidth,
    }));
    expect(painted.color).not.toBe('rgba(0, 0, 0, 0)');
    expect(painted.share).toBeCloseTo(0.62, 2);
    await expect(tab.locator('.backup-progress__text')).toContainText(
      'Etapa 2 de 3: anexos · 1,1 GB de 1,5 GB',
    );
    await expect.poll(() => lowContrast(page), { message: `progress (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`progress-${theme}`) });
  }

  // The screen asks again by itself, and the bar follows.
  progress = { ...progress, stage: 'joining', stageNumber: 3, percent: 90 };
  const bar = page.getByRole('progressbar', { name: 'Andamento do backup' });
  await expect(bar).toHaveAttribute('aria-valuenow', '90');
});

test('the backup on this server is listed; Baixar downloads it, Excluir asks first', async ({
  page,
}) => {
  await logIn(page, seed.backups.admin);
  const tab = await openBackupTab(page);
  const list = tab.getByRole('region', { name: 'Backups neste servidor' });
  const rows = list.locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Banco + arquivos');
  await expect(rows.first()).toContainText('Só neste servidor');

  const saved = await download(page, rows.first().getByRole('link', { name: /^Baixar o backup/ }));
  expect(saved.name).toBe(seed.backups.fileName);
  expect(saved.name).toMatch(/\.tar$/);
  expect(createHash('sha256').update(saved.bytes).digest('hex')).toBe(seed.backups.sha256);

  await rows
    .first()
    .getByRole('button', { name: /^Excluir o backup/ })
    .click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('sai só deste servidor');
  await expect(confirm).toContainText('continuam lá');
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await expect(rows).toHaveCount(1);

  await rows
    .first()
    .getByRole('button', { name: /^Excluir o backup/ })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click();
  await expect(list).toContainText('Nenhum backup neste servidor ainda.');
});

test('a destination opens in place with Voltar; Esc there goes back, not out', async ({ page }) => {
  await logIn(page, seed.backups.admin);
  const tab = await openBackupTab(page);

  await destination(tab, 'SFTP').click();
  const editor = page.getByRole('region', { name: 'SFTP', exact: true });
  await expect(editor.getByLabel('Servidor (host)')).toBeVisible();
  await expect(editor.getByLabel('Porta')).toHaveValue('22');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(tab.getByRole('region', { name: 'Backups neste servidor' })).toBeVisible();
  // Back on the tab, the focus is where the person left it.
  await expect(destination(tab, 'SFTP')).toBeFocused();

  await destination(tab, 'S3').click();
  await page.getByRole('button', { name: 'Voltar para Backup' }).click();
  await expect(tab.getByRole('region', { name: 'Destinos' })).toBeVisible();
  await expect(destination(tab, 'S3')).toBeFocused();

  // Esc in a confirmation opened from a page closes only the confirmation.
  await tab.getByRole('button', { name: 'Trocar chave' }).click();
  const keyStep = page.getByRole('region', { name: 'Chave de criptografia' });
  await download(page, keyStep.getByRole('button', { name: 'Gerar chave' }));
  await keyStep.getByRole('button', { name: 'Gerar outra chave' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('não serve mais');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(keyStep.getByText('Guarde a chave privada')).toBeVisible();
  await keyStep.getByRole('button', { name: 'Voltar para Backup' }).click();
  await expect(tab.getByRole('button', { name: 'Trocar chave' })).toBeFocused();
});

test('a database restored from another server: backups paused until turned on here', async ({
  page,
}) => {
  await logIn(page, seed.backups.restoredAdmin);
  const alert = page.getByRole('banner').getByRole('button', {
    name: 'Backups pausados: o banco ou a pasta de backups veio de outro lugar!',
  });
  await alert.click();
  const tab = page.getByRole('dialog', { name: 'Configurações' }).getByRole('tabpanel', {
    name: 'Backup',
  });
  const notice = tab.locator('.backup-paused');
  await expect(notice).toContainText('veio de outro lugar');
  await expect(tab.getByRole('button', { name: 'Fazer backup agora' })).toBeDisabled();

  await notice.getByRole('button', { name: 'Ativar backups neste servidor' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Os destinos continuam como estão');
  await confirm.getByRole('button', { name: 'Ativar backups' }).click();

  await expect(notice).toHaveCount(0);
  await expect(alert).toHaveCount(0);
  await expect(tab.getByRole('button', { name: 'Fazer backup agora' })).toBeEnabled();
});

async function logInAs(browser: Browser, person: { username: string; password: string }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(person.username);
  await page.getByLabel('Senha', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  return page;
}

test('a Membro and a Gestor get no Backup tab, and the server answers them 404', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.backups.member);
  await expect(companySettingsButton(page)).toHaveCount(0);
  expect((await page.request.get('/api/v1/company/backups')).status()).toBe(404);

  await logIn(page, seed.backups.admin);
  const manager = { username: `gestor-backup-${Date.now()}`, password: 'gestor-e2e-senha' };
  await createPerson(page, { ...manager, name: 'Gina Gestora', role: 'manager' });
  const theirs = await logInAs(browser, manager);
  const panel = await openCompanySettings(theirs);
  await expect(panel.getByRole('tab').first()).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Backup' })).toHaveCount(0);
  expect((await theirs.request.get('/api/v1/company/backups')).status()).toBe(404);
  await theirs.context().close();
});
