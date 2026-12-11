// Report empty states and action placement requested in the supplied layout screenshots.
import { expect, test } from '@playwright/test';
import { logIn, PERSON_PASSWORD, postJson, seed } from './support/session.js';

test('report links center their text and both filter forms center their actions', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto('/relatorios');
  for (const link of await page.locator('.reports__card .button').all()) {
    const offset = await link.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      const button = node.getBoundingClientRect();
      return Math.abs(text.y + text.height / 2 - button.y - button.height / 2);
    });
    expect(offset).toBeLessThan(2);
  }
  for (const path of ['/relatorios/planilhas', '/relatorios/horas-por-projeto']) {
    await page.goto(path);
    await expect(page.locator('.reports__form')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Navegação de relatórios' })).toHaveCount(0);
    await expect(page.getByLabel('Incluir campos customizados')).toHaveCount(0);
    const offset = await page.locator('.reports__actions').evaluate((node) => {
      const bar = node.getBoundingClientRect();
      const children = [...node.children].map((child) => child.getBoundingClientRect());
      const left = Math.min(...children.map((rect) => rect.left));
      const right = Math.max(...children.map((rect) => rect.right));
      return Math.abs((left + right) / 2 - (bar.left + bar.right) / 2);
    });
    expect(offset).toBeLessThan(2);
    if (path.endsWith('planilhas')) {
      await expect(page.getByRole('heading', { name: 'Planilhas', exact: true })).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Timesheet Por Cliente', level: 1 }),
      ).toBeVisible();
    }
  }
});

test('empty timesheets omit zero ranges and report filter summaries stay inside the panel', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/clients', {
    name: 'Cliente sem horas para layout',
  });
  // Justificativas do dia are a person's, whatever the client: a report of everybody would list the
  // days other specs justified (justification-reasons.spec.ts), so this one is of a person with none.
  await postJson(page, '/api/v1/users', {
    username: 'sem-horas-para-layout',
    name: 'Pessoa sem horas para layout',
    role: 'member',
    password: PERSON_PASSWORD,
  });
  for (const [path, action] of [
    ['/relatorios/planilhas', 'Consultar'],
    ['/relatorios/horas-por-projeto', 'Gerar'],
  ]) {
    await page.goto(path!);
    await page.getByRole('combobox', { name: /^Cliente / }).click();
    await page.getByRole('option', { name: 'Cliente sem horas para layout', exact: true }).click();
    await page.getByRole('combobox', { name: /^Usuário / }).click();
    await page.getByRole('option', { name: 'Pessoa sem horas para layout', exact: true }).click();
    await page.getByRole('button', { name: action!, exact: true }).click();
    const result = page.locator('.reports__result');
    await expect(result.locator('.reports__applied')).toContainText(
      'Cliente sem horas para layout',
    );
    await expect(result.getByRole('button', { name: 'Revisar filtros' })).toBeVisible();
    await expect(result.getByRole('heading', { level: 2 })).toHaveCount(0);
    await expect(page.getByText('Nenhum registro no período.').first()).toBeVisible();
    await expect(page.locator('.reports__pagination')).toHaveCount(0);
    await expect(page.getByText('0–0 de 0 registros', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: `e2e/screenshots/report-layout-${action}.png`, fullPage: true });
  }
});
