// Real settings persistence and project export controls on an isolated migrated database.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { PROJECT_TASKS_PAGE_SIZE } from '@rr/shared';

test('company and individual holidays save independently and remain visible after reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const person = await postJson<{ id: string }>(page, '/api/v1/users', {
    name: 'Calendar person',
    username: `calendar-${Date.now()}`,
    role: 'member',
  });
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Feriados', exact: true }).click();
  const company = panel.getByRole('region', { name: 'Feriados da empresa' });
  await company.getByRole('button', { name: 'Adicionar feriado' }).click();
  await company.getByLabel('Nome do feriado').fill('Feriado compartilhado e2e');
  await company.getByLabel('Data do feriado').fill('2032-12-25');
  await company.getByLabel('Repetir anualmente').check();
  await company.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(company.getByRole('listitem')).toContainText(['Feriado compartilhado e2e']);
  await page.screenshot({
    path: fileURLToPath(new URL('./screenshots/holidays-company.png', import.meta.url)),
  });
  await panel.getByRole('tab', { name: 'Usuários', exact: true }).click();
  await panel
    .getByRole('row')
    .filter({ hasText: 'Calendar person' })
    .getByRole('button', { name: 'Editar Calendar person', exact: true })
    .click();
  // Since 45061af6 the person's list holds only their own holidays; the company's still apply and
  // show, fainter, on the small calendar beside it.
  const personal = panel.getByRole('region', { name: 'Feriados individuais' });
  await expect(personal).toContainText('Os feriados da empresa também se aplicam.');
  await expect(personal).toContainText('Nenhum feriado cadastrado.');
  await expect(personal).not.toContainText('Feriado compartilhado e2e');
  await personal.getByRole('button', { name: 'Adicionar feriado' }).click();
  await personal.getByLabel('Nome do feriado').fill('Feriado pessoal e2e');
  await personal.getByLabel('Data do feriado').fill('2032-12-26');
  await personal.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(personal.getByRole('listitem')).toHaveText([/Feriado pessoal e2e/]);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Usuários', exact: true }).click();
  await panel
    .getByRole('row')
    .filter({ hasText: 'Calendar person' })
    .getByRole('button', { name: 'Editar Calendar person', exact: true })
    .click();
  await expect(personal.getByRole('listitem')).toHaveText([/Feriado pessoal e2e/]);
  await personal.screenshot({
    path: fileURLToPath(new URL('./screenshots/holidays-personal-light.png', import.meta.url)),
  });
  const effective = await page.request.get(`/api/v1/holidays?userId=${person.id}`);
  expect((await effective.json()).items).toHaveLength(2);
  const companyOnly = await page.request.get('/api/v1/holidays');
  expect((await companyOnly.json()).items).toHaveLength(1);
  await personal.getByRole('button', { name: 'Editar Feriado pessoal e2e', exact: true }).click();
  await personal.getByLabel('Nome do feriado').fill('Feriado pessoal atualizado');
  await personal.getByRole('button', { name: 'Salvar Feriado pessoal e2e', exact: true }).click();
  await expect(personal).toContainText('Feriado pessoal atualizado');
  await personal
    .getByRole('button', { name: 'Remover feriado Feriado pessoal atualizado', exact: true })
    .click();
  await expect(personal.getByRole('listitem')).toHaveCount(0);
  await expect(personal).toContainText('Nenhum feriado cadastrado.');
});

test('project tasks export selected rows or all matching rows across pages', async ({ page }) => {
  await logIn(page, seed.userA);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Export browser client',
  });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    name: 'Export browser project',
    clientId: client.id,
  });
  for (let i = 0; i < 26; i++)
    await postJson(page, '/api/v1/tasks', {
      boardId: seed.boardId,
      projectId: project.id,
      title: `Export browser row ${i}`,
    });
  await page.goto(`/projetos/${project.id}?tab=tasks`);
  const table = page.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(PROJECT_TASKS_PAGE_SIZE + 1);
  await page.getByRole('checkbox', { name: 'Selecionar tarefas desta página' }).check();
  const downloadPromise = page.waitForEvent('download');
  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith(`/projects/${project.id}/tasks/export`),
  );
  await page
    .getByRole('button', { name: `Exportar selecionadas (${PROJECT_TASKS_PAGE_SIZE})` })
    .click();
  expect((await requestPromise).postDataJSON().numbers).toHaveLength(PROJECT_TASKS_PAGE_SIZE);
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`tarefas-projeto-${project.id}.xlsx`);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).subarray(0, 2).toString()).toBe('PK');
  await page.getByRole('button', { name: 'Próxima página', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(27 - PROJECT_TASKS_PAGE_SIZE);
  await page.getByRole('checkbox', { name: 'Selecionar tarefas desta página' }).check();
  await expect(page.getByRole('button', { name: 'Exportar selecionadas (26)' })).toBeVisible();
  await page.screenshot({
    path: fileURLToPath(new URL('./screenshots/project-task-export.png', import.meta.url)),
  });
  const massRequest = page.waitForRequest((request) =>
    request.url().endsWith(`/projects/${project.id}/tasks/export`),
  );
  const allDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar todas (26)' }).click();
  expect((await massRequest).postDataJSON().numbers).toBeUndefined();
  expect((await allDownload).suggestedFilename()).toMatch(/\.xlsx$/);
  await page.getByRole('searchbox', { name: 'Buscar tarefas do projeto' }).fill('row 25');
  await expect(page.getByRole('button', { name: 'Exportar selecionadas (26)' })).toHaveCount(0);
});
