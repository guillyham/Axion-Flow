// Screenshots of the Eu screen and Perfis de permissão for the side-by-side check against the Fluxo
// prototype, at 1440×900, dark and light, in e2e/screenshots/u4/: every state the app can reach
// (the lists, Tempo, Ajustar horas with its editor and Etapa list, Justificar o dia, Perfis), and
// the prototype's own renders (proto-*.png) next to them. Every state must pass the AA check.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickerField } from './support/pickers.js';
import { logIn, people, postTask, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/u4/${name}.png`, import.meta.url));

const render = (name: string) =>
  new URL(`../../../docs/design/2026-11-27-fluxo/renders/${name}.html`, import.meta.url).href;

const TASKS = [
  { title: '[TESTE] 52906 - Ajuste na geração de e-mails', due: '2026-11-20T15:00:00.000Z' },
  { title: 'Nova API - Transferência de Cadastro Prévio para Cliente', urgent: true },
  { title: 'Projeto RR' },
];

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

async function shoot(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

test('the prototype renders, for the comparison', async ({ page }) => {
  const renders = [
    'eu',
    'eu-time',
    'eu-adj',
    'eu-just',
    'l-eu',
    'perfis',
    'perfis-admin',
    'l-perfis',
  ];
  for (const name of renders) {
    await page.goto(render(name));
    await page.screenshot({ path: screenshot(`proto-${name}`) });
  }
});

test('Eu and Perfis, dark and light, every state', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  for (const task of TASKS) {
    await postTask(page, {
      boardId: seed.boardId,
      title: task.title,
      assigneeIds: [ana.id],
      isUrgent: task.urgent ?? false,
      ...(task.due ? { desiredDueAt: task.due } : {}),
    });
  }

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto('/eu');
    // Eu comes back where the person left it (the first theme ends on Tempo): back to the list.
    await page.getByRole('tab', { name: /^Tarefas para mim/ }).click();
    const forMe = page.getByRole('list', { name: 'Tarefas para mim' });
    await expect(forMe.getByText(TASKS[2]!.title)).toBeVisible();
    await shoot(page, `eu-${theme}`);

    await pickerField(page.locator('body'), 'Situação').click();
    await expect(page.getByRole('listbox', { name: 'Situação', exact: true })).toBeVisible();
    await shoot(page, `eu-situation-${theme}`);
    await page.keyboard.press('Escape');

    await pickerField(page.locator('body'), 'Ordenar').click();
    await expect(page.getByRole('listbox', { name: 'Ordenar', exact: true })).toBeVisible();
    await shoot(page, `eu-sort-${theme}`);
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: /^Que criei/ }).click();
    await expect(page.getByRole('list', { name: 'Que criei' })).toBeVisible();
    await shoot(page, `eu-created-${theme}`);

    await page.getByRole('tab', { name: /^Que sigo/ }).click();
    await expect(page.getByRole('list', { name: 'Que sigo' })).toBeVisible();
    await shoot(page, `eu-follow-${theme}`);

    await page.getByRole('tab', { name: 'Tempo' }).click();
    await expect(page.getByRole('region', { name: 'Semana' })).toBeVisible();
    await shoot(page, `eu-time-${theme}`);

    await page.getByRole('button', { name: 'Ajustar este dia' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
    await expect(dialog).toBeVisible();
    await shoot(page, `eu-adj-${theme}`);

    const first = dialog.getByRole('button', { name: /^Adicionar horas na tarefa/ }).first();
    await first.click();
    await dialog.getByRole('textbox', { name: 'ADICIONAR' }).fill('3h30');
    await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await dialog
      .getByRole('button', { name: /^Adicionar horas na tarefa/ })
      .nth(1)
      .click();
    await pickerField(dialog, 'Etapa').click();
    await expect(dialog.getByRole('listbox', { name: 'Etapa' })).toBeVisible();
    await shoot(page, `eu-adj-editing-${theme}`);
    await page.keyboard.press('Escape');

    await dialog.getByRole('tab', { name: 'Justificar o dia' }).click();
    await expect(dialog.getByRole('radiogroup', { name: 'Motivo' })).toBeVisible();
    await shoot(page, `eu-just-${theme}`);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();

    // Perfis is a tab of the Configurações panel, opened from the top bar's gear.
    const panel = await openCompanySettings(page);
    await panel.getByRole('tab', { name: 'Perfis' }).click();
    await expect(panel.getByRole('listbox', { name: 'Perfis' })).toBeVisible();
    await shoot(page, `perfis-${theme}`);
    await panel.getByRole('button', { name: 'Fechar' }).click();
  }

  await setTheme(page, 'dark');
});
