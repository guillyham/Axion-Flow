// A project's Anexos › Baixar (.zip): with nothing checked it downloads every file of the
// project, with rows checked only those. The spec opens each downloaded archive and reads what
// is inside, names included: two files called "relatorio.pdf" come out as "relatorio.pdf" and
// "relatorio (2).pdf". Each run makes a project of its own, so runs never see each other's files.
import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { lowContrast } from './support/contrast.js';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

let project: { id: string; name: string };

/** The files inside a downloaded .zip, by name, as text. */
async function unzipped(download: Download): Promise<Record<string, string>> {
  const bytes = await readFile((await download.path())!);
  const entries = unzipSync(new Uint8Array(bytes));
  return Object.fromEntries(
    Object.entries(entries).map(([name, content]) => [name, Buffer.from(content).toString()]),
  );
}

async function upload(page: Page, number: number, name: string, content: string) {
  const res = await page.request.post(`/api/v1/tasks/${number}/attachments`, {
    multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(content) } },
  });
  expect(res.ok(), `upload ${name}`).toBe(true);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: `Cliente Anexos zip ${Date.now()}`,
  });
  project = await postJson(page, '/api/v1/projects', {
    clientId: client.id,
    name: `Anexos zip ${Date.now()}`,
  });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Anexos zip ${Date.now()}`,
    memberIds: [ana.id],
  });
  const task = await postTask<{ number: number }>(page, {
    boardId: board.id,
    projectId: project.id,
    title: 'Relatórios do mês',
  });
  await upload(page, task.number, 'relatorio.pdf', 'primeiro relatório');
  await upload(page, task.number, 'relatorio.pdf', 'segundo relatório');
  await upload(page, task.number, 'notas.txt', 'notas da reunião');
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test('Baixar downloads the checked files, or all of them with none checked', async ({ page }) => {
  await page.goto(`/projetos/${project.id}?tab=files`);
  const panel = page.getByRole('tabpanel');
  await expect(panel.locator('tbody tr')).toHaveCount(3);

  await panel.getByRole('checkbox', { name: 'Selecionar notas.txt' }).check();
  await expect(panel).toContainText('1 selecionado');
  const checkedOnly = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Baixar 1 (.zip)' }).click();
  expect(await unzipped(await checkedOnly)).toEqual({ 'notas.txt': 'notas da reunião' });

  await panel.getByRole('button', { name: 'Limpar seleção' }).click();
  const everything = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Baixar todos (.zip)' }).click();
  const archive = await everything;

  expect(archive.suggestedFilename()).toMatch(
    new RegExp(`^Anexos - ${project.name} - \\d{4}-\\d{2}-\\d{2}\\.zip$`),
  );
  expect(await unzipped(archive)).toEqual({
    'notas.txt': 'notas da reunião',
    'relatorio.pdf': 'segundo relatório',
    'relatorio (2).pdf': 'primeiro relatório',
  });
  await page.screenshot({ path: 'e2e/screenshots/project-files-zip.png', fullPage: true });
});

// Owner, 2026-12-16: among .png, .html and the rest, only the .sql in the .zip.
test('Tipo keeps the chosen file types in the list and in the .zip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    await page.goto(`/projetos/${project.id}?tab=files`);
    const panel = page.getByRole('tabpanel');
    const types = panel.getByRole('group', { name: 'Tipo' });
    await expect(types.getByRole('button')).toHaveText([/^\.pdf 2$/, /^\.txt 1$/]);

    await types.getByRole('button', { name: '.pdf 2' }).click();
    await expect(panel.locator('tbody tr')).toHaveCount(2);
    await expect(types.getByRole('button', { name: '.txt 1' })).toBeVisible();
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Baixar 2 (.zip)' }).click();
    expect(Object.keys(await unzipped(await download)).sort()).toEqual([
      'relatorio (2).pdf',
      'relatorio.pdf',
    ]);
    await expect.poll(() => lowContrast(page), { message: `types-${theme}` }).toEqual([]);
    await page.screenshot({ path: `e2e/screenshots/project-file-types-${theme}.png` });

    await types.getByRole('button', { name: 'Todos os tipos' }).click();
    await expect(panel.locator('tbody tr')).toHaveCount(3);
  }
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
});

test("the header's checkbox checks the whole page for Baixar", async ({ page }) => {
  await page.goto(`/projetos/${project.id}?tab=files`);
  const panel = page.getByRole('tabpanel');

  await panel.getByRole('checkbox', { name: 'Selecionar anexos desta página' }).check();

  await expect(panel).toContainText('3 selecionados');
  await expect(panel.getByRole('button', { name: 'Baixar 3 (.zip)' })).toBeEnabled();
});
