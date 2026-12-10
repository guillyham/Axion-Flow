// The error registry from the browser: an error in the page is reported by itself, with no action
// from the person, and an admin finds it in Configurações › Erros, opens it to read who ran into
// it and the stack, and marks it resolved. "Reportar problema" puts the person's sentence on that
// error. A member gets no Erros tab. Exportar downloads the listed errors for the developers.
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { logIn, seed } from './support/session.js';
import { companySettingsButton, openCompanySettings } from './support/settings.js';

/** Throws in the page outside any handler, as a bug would, and waits until it was reported. */
async function forceClientError(page: Page, message: string): Promise<void> {
  const reported = page.waitForResponse(
    (response) => response.url().endsWith('/api/v1/error-reports') && response.status() === 204,
  );
  await page.evaluate((text) => {
    setTimeout(() => {
      throw new Error(text);
    });
  }, message);
  await reported;
}

/** What a download from the page holds, as text. */
async function readDownload(download: Download): Promise<string> {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Picks in the list's Situação filter. Not `pickIn`: each row's own field, "Situação de …", also
 * starts with the word.
 */
async function pickStatusFilter(errors: Locator, status: string) {
  await errors.getByRole('combobox', { name: 'Situação', exact: true }).click();
  const list = errors.getByRole('listbox', { name: 'Situação', exact: true });
  await list.getByRole('option', { name: status, exact: true }).click();
  await expect(list).toHaveCount(0);
}

async function openErrorsTab(page: Page) {
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Erros' }).click();
  return panel.getByRole('tabpanel', { name: 'Erros' });
}

test('an error in the browser shows up for the admin, who reads it and marks it resolved', async ({
  page,
}) => {
  const message = `Erro forçado no e2e ${Date.now()}`;
  await logIn(page, seed.userB);
  await forceClientError(page, message);

  // The member says what they were doing: it goes onto that error.
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Reportar problema' }).click();
  const report = page.getByRole('dialog', { name: 'Reportar problema' });
  await report
    .getByLabel('O que você estava fazendo quando o problema aconteceu?')
    .fill('Eu estava olhando os quadros');
  await report.getByRole('button', { name: 'Enviar' }).click();
  await expect(report.getByRole('status')).toHaveText('Obrigado! A equipe vai ver o seu relato.');
  await report.getByRole('button', { name: 'Fechar' }).click();

  // A member has no Erros tab: Configurações is not even offered to the default Membro.
  await expect(companySettingsButton(page)).toHaveCount(0);

  await logIn(page, seed.userA);
  const errors = await openErrorsTab(page);
  const row = errors.getByRole('listitem').filter({ hasText: message });
  await expect(row).toContainText('Erro no navegador');
  await expect(row).toContainText('/boards');
  await expect(row).toContainText('1 vez');
  await expect(row).toContainText('1 pessoa');

  await row.getByRole('button', { name: new RegExp(message) }).click();
  const occurrences = row.getByRole('list', { name: 'Ocorrências' });
  await expect(occurrences).toContainText(seed.userB.name);
  await expect(occurrences).toContainText('Disse: “Eu estava olhando os quadros”');
  await expect(occurrences.locator('pre')).toContainText(message);

  await pickIn(row, `Situação de ${message}`, 'Resolvido');
  // The list shows the open ones by default: a resolved error leaves it.
  await expect(errors.getByRole('listitem').filter({ hasText: message })).toHaveCount(0);
  await pickStatusFilter(errors, 'Resolvidos');
  await expect(errors.getByRole('listitem').filter({ hasText: message })).toBeVisible();
});

test('Exportar downloads the errors the filters show, with their stacks, for the developers', async ({
  page,
}) => {
  const message = `Erro para exportar ${Date.now()}`;
  await logIn(page, seed.userB);
  await forceClientError(page, message);

  await logIn(page, seed.userA);
  const errors = await openErrorsTab(page);
  await expect(errors.getByRole('listitem').filter({ hasText: message })).toBeVisible();

  const jsonDownload = page.waitForEvent('download');
  await errors.getByRole('button', { name: 'Exportar', exact: true }).click();
  const json = await jsonDownload;
  expect(json.suggestedFilename()).toMatch(/^rr-erros-\d{4}-\d{2}-\d{2}\.json$/);
  const file = JSON.parse(await readDownload(json));
  expect(file.filters).toEqual({ sort: 'recent', status: 'open' });
  const exported = file.errors.find((error: { message: string }) => error.message === message);
  expect(exported).toMatchObject({ kindLabel: 'Erro no navegador', statusLabel: 'Aberto' });
  expect(exported.occurrences[0].userName).toBe(seed.userB.name);
  expect(exported.occurrences[0].stack).toContain(message);

  const markdownDownload = page.waitForEvent('download');
  await errors.getByRole('button', { name: 'Exportar em Markdown' }).click();
  const markdown = await markdownDownload;
  expect(markdown.suggestedFilename()).toMatch(/^rr-erros-\d{4}-\d{2}-\d{2}\.md$/);
  // The message sits in a code span, so pasted elsewhere it reads as data (export.ts).
  expect(await readDownload(markdown)).toContain(`. \`${message}\``);
});

test('Limpar marks every open error resolved after asking, and a cleared error stays findable', async ({
  page,
}) => {
  const first = `Erro para limpar A ${Date.now()}`;
  const second = `Erro para limpar B ${Date.now()}`;
  await logIn(page, seed.userA);
  await forceClientError(page, first);
  await forceClientError(page, second);
  const errors = await openErrorsTab(page);
  await expect(errors.getByText(first)).toBeVisible();

  // Cancelling the question changes nothing.
  await errors.getByRole('button', { name: 'Limpar', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: /^Limpar os erros abertos\?/ });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancelar' }).click();
  await expect(errors.getByText(first)).toBeVisible();

  await errors.getByRole('button', { name: 'Limpar', exact: true }).click();
  await ask.getByRole('button', { name: 'Limpar', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(errors.getByText('Nenhum erro por aqui.')).toBeVisible();
  await expect(errors.getByRole('button', { name: 'Limpar', exact: true })).toBeDisabled();

  await pickStatusFilter(errors, 'Resolvidos');
  await expect(errors.getByText(first)).toBeVisible();
  await expect(errors.getByText(second)).toBeVisible();
});
