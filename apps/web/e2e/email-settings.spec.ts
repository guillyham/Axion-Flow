// Configurações › E-mail from the browser (user request 2026-11-29): an admin saves the company's
// SMTP gateway, and after a reload the form shows it again with "Senha salva" and an empty box
// for a new password (the password itself never comes back). Enviar e-mail de teste reaches a
// fake SMTP server started here, in the test process, and a refused login is said in pt-BR.
// Also AA contrast and screenshots, dark and light.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
// By path, not @rr/api: Playwright only maps .js to .ts outside node_modules.
import { startFakeSmtpServer, type FakeSmtpServer } from '../../api/src/test/fake-smtp-server.js';
import { lowContrast } from './support/contrast.js';
import { pickerField, pickIn } from './support/pickers.js';
import { logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const SMTP_USERNAME = 'rr@empresa.test';
// Not a real password: only the fake server below ever sees it.
const SMTP_PASSWORD = 'senha-e2e-123';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/email-settings/${name}.png`, import.meta.url));

let smtp: FakeSmtpServer;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  smtp = await startFakeSmtpServer({ username: SMTP_USERNAME, password: SMTP_PASSWORD });
});

test.afterAll(async ({ browser }) => {
  await smtp?.close();
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

async function openEmailTab(page: Page): Promise<Locator> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  // Configurações opens from the gear in the top bar.
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'E-mail' }).click();
  return panel.getByRole('tabpanel', { name: 'E-mail' });
}

async function saveWithPassword(tab: Locator, password: string): Promise<void> {
  const passwordBox = tab.getByLabel(/^(Nova senha|Senha)$/);
  await passwordBox.fill(password);
  await tab.getByRole('button', { name: 'Salvar' }).click();
  await expect(tab.getByRole('status')).toHaveText('Configurações de e-mail salvas.');
}

async function sendTest(tab: Locator, to: string): Promise<void> {
  await tab.getByLabel('Enviar para').fill(to);
  await tab.getByRole('button', { name: 'Enviar e-mail de teste' }).click();
}

test('an admin saves the gateway; after a reload it shows again with "Senha salva"', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const tab = await openEmailTab(page);

  await tab.getByLabel('Ativado: enviar e-mails por este servidor').check();
  await tab.getByLabel('Servidor (host)').fill('127.0.0.1');
  await pickIn(tab, 'Segurança', 'Nenhuma');
  await tab.getByLabel('Porta').fill(String(smtp.port));
  await tab.getByLabel('Usuário').fill(SMTP_USERNAME);
  await tab.getByLabel('Nome do remetente').fill('RR');
  await tab.getByLabel('E-mail do remetente').fill('nao-responda@empresa.test');
  await tab.getByLabel('Responder para (opcional)').fill('suporte@empresa.test');
  await saveWithPassword(tab, SMTP_PASSWORD);

  await page.reload();
  const again = await openEmailTab(page);
  await expect(again.getByLabel('Servidor (host)')).toHaveValue('127.0.0.1');
  await expect(again.getByLabel('Porta')).toHaveValue(String(smtp.port));
  await expect(pickerField(again, 'Segurança')).toHaveText('Nenhuma');
  await expect(again.getByLabel('Responder para (opcional)')).toHaveValue('suporte@empresa.test');
  await expect(again.getByText('Senha salva')).toBeVisible();
  await expect(again.getByLabel('Nova senha')).toHaveValue('');
  await expect(page.locator('body')).not.toContainText(SMTP_PASSWORD);
});

test('Enviar e-mail de teste says it was sent, and the fake server got it', async ({ page }) => {
  await logIn(page, seed.userA);
  const tab = await openEmailTab(page);
  const before = smtp.received.length;

  await sendTest(tab, 'ana@empresa.test');

  await expect(tab.getByRole('status')).toHaveText(
    'E-mail de teste enviado para ana@empresa.test. Confira a caixa de entrada.',
  );
  expect(smtp.received.length).toBe(before + 1);
  expect(smtp.received.at(-1)!.to).toEqual(['ana@empresa.test']);
});

test('a refused login is said in pt-BR, with the server words beside it', async ({ page }) => {
  await logIn(page, seed.userA);
  const tab = await openEmailTab(page);
  await saveWithPassword(tab, 'senha-errada');

  await sendTest(tab, 'ana@empresa.test');

  const failure = tab.getByRole('alert');
  await expect(failure).toContainText('O servidor recusou o usuário ou a senha.');
  await expect(failure).toContainText('Resposta do servidor:');
  await expect(failure).toContainText('535');

  // Put the right password back for the next tests.
  await saveWithPassword(tab, SMTP_PASSWORD);
});

test('unsaved changes wait for Salvar before a test send', async ({ page }) => {
  await logIn(page, seed.userA);
  const tab = await openEmailTab(page);

  await tab.getByLabel('Nome do remetente').fill('Outro nome');

  await expect(tab.getByText('Salve as configurações antes de enviar o teste')).toBeVisible();
  await tab.getByLabel('Enviar para').fill('ana@empresa.test');
  await expect(tab.getByRole('button', { name: 'Enviar e-mail de teste' })).toBeDisabled();
});

test('the E-mail section passes AA contrast, dark and light', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const tab = await openEmailTab(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(tab.getByText('Senha salva')).toBeVisible();

    await sendTest(tab, 'ana@empresa.test');
    await expect(tab.getByRole('status')).toContainText('E-mail de teste enviado');
    await tab.getByRole('status').scrollIntoViewIfNeeded();
    await expect.poll(() => lowContrast(page), { message: `sent (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`sent-${theme}`), fullPage: true });

    await tab.getByLabel('Servidor (host)').fill('smtp://errado');
    await expect(tab.getByRole('alert')).toContainText('sem smtp://');
    await expect.poll(() => lowContrast(page), { message: `problems (${theme})` }).toEqual([]);
    await page.screenshot({ path: screenshot(`problems-${theme}`), fullPage: true });
    await page.keyboard.press('Escape');
  }
});
