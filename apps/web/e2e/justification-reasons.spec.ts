// Motivos de justificativa, from end to end: whoever keeps the list adds reasons in Configurações,
// drags one to another place and archives another; Eu › Ajustar › Justificar o dia offers them in
// that order with "Outro" last, and a day keeps the reason it was saved with. Also AA contrast and
// screenshots of both, dark and light.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/justification-reasons/${name}.png`, import.meta.url));

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

async function openReasons(page: Page): Promise<Locator> {
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Motivos de justificativa' }).click();
  return panel.getByRole('tabpanel', { name: 'Motivos de justificativa' });
}

async function addReason(tab: Locator, name: string): Promise<void> {
  await tab.getByRole('button', { name: 'Adicionar motivo' }).click();
  await tab.getByRole('textbox', { name: 'Nome do novo motivo' }).fill(name);
  await tab.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(tab.getByRole('listitem').filter({ hasText: name })).toBeVisible();
}

/** Opens today's Ajustar on Justificar o dia. */
async function openJustify(page: Page): Promise<Locator> {
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Tempo' }).click();
  await page.getByRole('button', { name: 'Ajustar este dia' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
  await dialog.getByRole('tab', { name: 'Justificar o dia' }).click();
  return dialog;
}

// The other specs find the installation as it was: no reasons, the dark theme, today unjustified
// is the one thing that stays (a justification is never deleted).
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  const { items } = await getJson<{ items: { id: string }[] }>(
    page,
    '/api/v1/justification-reasons',
  );
  for (const reason of items) {
    await page.request.patch(`/api/v1/justification-reasons/${reason.id}`, {
      data: { isArchived: true },
    });
  }
  await page.close();
});

test('reasons kept in Configurações are what Justificar o dia offers', async ({ page }) => {
  await logIn(page, seed.userA);
  const tab = await openReasons(page);
  await expect(tab).toContainText('Nenhum motivo ainda.');

  await addReason(tab, 'Consulta médica');
  await addReason(tab, 'Atendimento externo');
  await addReason(tab, 'Greve de ônibus');
  const rows = tab.getByRole('listitem');

  // "Outro" is the form's own choice.
  await tab.getByRole('button', { name: 'Adicionar motivo' }).click();
  await tab.getByRole('textbox', { name: 'Nome do novo motivo' }).fill('outro');
  await expect(tab.getByText('“Outro” já aparece sozinho no fim da lista.')).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
  await tab.getByRole('button', { name: 'Cancelar' }).click();

  // The last one to the top by the mouse, then down one place by the keyboard.
  const saved = () =>
    page.waitForResponse((res) => res.url().endsWith('/justification-reasons/order') && res.ok());
  const grip = tab.getByRole('button', { name: 'Arrastar Greve de ônibus' });
  const from = (await grip.boundingBox())!;
  const top = (await rows.first().boundingBox())!;
  const firstSave = saved();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, top.y + top.height / 2, { steps: 12 });
  await page.screenshot({ path: screenshot('dragging-dark') });
  await page.mouse.up();
  await firstSave;
  await expect(rows).toHaveText([/Greve/, /Consulta/, /Atendimento/]);

  const secondSave = saved();
  await grip.focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  await page.keyboard.press('Space');
  await secondSave;
  await expect(rows).toHaveText([/Consulta/, /Greve/, /Atendimento/]);

  await tab.getByRole('button', { name: 'Arquivar Greve de ônibus' }).click();
  await expect(rows).toHaveText([/Consulta/, /Atendimento/]);

  const dialog = await openJustify(page);
  const reasons = dialog.getByRole('radio');
  await expect(reasons).toHaveText(['Consulta médica', 'Atendimento externo', 'Outro']);
  const save = dialog.getByRole('button', { name: 'Salvar justificativa' });
  await dialog.getByRole('radio', { name: 'Outro' }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Consulta médica' }).click();
  await save.click();
  await expect(dialog).toHaveCount(0);

  // Renamed since, the reason still reads on that day as it was saved.
  const again = await openReasons(page);
  await again.getByRole('button', { name: 'Editar Consulta médica' }).click();
  await again.getByRole('textbox', { name: 'Nome de Consulta médica' }).fill('Saúde');
  await again.getByRole('button', { name: 'Salvar Consulta médica' }).click();
  await expect(again.getByRole('listitem').first()).toContainText('Saúde');
  const reopened = await openJustify(page);
  await expect(reopened.getByRole('radio')).toHaveText([
    'Saúde',
    'Atendimento externo',
    'Consulta médica',
    'Outro',
  ]);
  await expect(reopened.getByRole('radio', { name: 'Consulta médica' })).toBeChecked();
});

for (const theme of ['dark', 'light'] as const) {
  test(`AA contrast of the tab and of Justificar o dia, ${theme}`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    await page.reload();
    const tab = await openReasons(page);
    await tab.getByText(/^Mostrar arquivados/).click();
    await expect(tab.getByText('Arquivado', { exact: true })).toBeVisible();
    await page.screenshot({ path: screenshot(`tab-${theme}`) });
    expect(await lowContrast(page)).toEqual([]);

    const dialog = await openJustify(page);
    await expect(dialog.getByRole('radio').first()).toBeVisible();
    await page.screenshot({ path: screenshot(`justify-${theme}`) });
    expect(await lowContrast(page)).toEqual([]);
  });
}
