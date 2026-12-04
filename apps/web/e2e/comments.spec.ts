// Comentários, Anexos and Registro in the task screen (plan: delivery 1, Task W3; spec §21, §22,
// §26). The key case: on the Teste follow-up of a chain, a comment with a file and "Adicionar
// comentário à tarefa principal" ticked shows on the main task too, file and all.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, people, postJson, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

type ChainTask = {
  number: number;
  chain: { followups: { id: string; typeName: string; task: { number: number } | null }[] };
};

/** A Desenvolvimento task with Ana assigned and a chain Revisão → Teste, none created yet. */
async function createChain(page: Page, title: string): Promise<ChainTask> {
  const { ana } = await people(page);
  return postJson<ChainTask>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title,
    typeId: await typeId(page, 'Desenvolvimento'),
    assigneeIds: [ana.id],
    followups: [{ typeId: await typeId(page, 'Revisão') }, { typeId: await typeId(page, 'Teste') }],
  });
}

async function createTask(page: Page, title: string): Promise<number> {
  return (
    await postJson<{ number: number }>(page, '/api/v1/tasks', { boardId: seed.boardId, title })
  ).number;
}

/** The task's tab, on one of its parts (Descrição, Comentários, Anexos, Registro). */
async function openPart(page: Page, number: number, part: string): Promise<Locator> {
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('tab', { name: part }).click();
  const panel = screen.getByRole('tabpanel', { name: part });
  // Registro opens as Árvore; these checks read the list.
  if (part === 'Registro') await panel.getByRole('button', { name: 'Lista' }).click();
  return panel;
}

/** The sentence of each Registro entry, without its decorative kind mark and its time. */
function logSentences(log: Locator): Locator {
  return log.getByRole('listitem').locator('.task-log__what');
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

/** Clicks the link and answers the bytes the browser saved. */
async function download(page: Page, link: Locator): Promise<Buffer> {
  const [saved] = await Promise.all([page.waitForEvent('download'), link.click()]);
  return readFile((await saved.path())!);
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: default theme, no task tabs, no
  // board tab (the window test opens the board, and a board tab adds a second board link).
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await context.close();
});

test('a comment with a file on the Teste follow-up, ticked for the main task, shows on the main task too', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const main = await createChain(page, 'Cadastro de serviços');
  // The chain is created in order: Revisão, then Teste.
  const [revisaoItem, testeItem] = main.chain.followups;
  await postJson(page, `/api/v1/followups/${revisaoItem!.id}/create`, {});
  const teste = await postJson<{ number: number }>(
    page,
    `/api/v1/followups/${testeItem!.id}/create`,
    {},
  );
  const bytes = Buffer.from('relatório do teste: 3 falhas, 12 passaram\n');

  // On the main task there is no main task to copy to: no switch.
  const mainComments = await openPart(page, main.number, 'Comentários');
  await expect(mainComments.getByRole('textbox', { name: 'Escrever um comentário' })).toBeVisible();
  await expect(mainComments.getByRole('checkbox')).toHaveCount(0);

  // On the Teste follow-up: write, attach (it uploads at once), tick, send.
  const comments = await openPart(page, teste.number, 'Comentários');
  await comments
    .getByRole('textbox', { name: 'Escrever um comentário' })
    .fill('Testei o cadastro; o relatório vai anexo.');
  await comments
    .getByLabel('Arquivos para o comentário')
    .setInputFiles({ name: 'relatorio-teste.txt', mimeType: 'text/plain', buffer: bytes });
  const pending = comments.getByRole('list', { name: 'Arquivos do comentário' });
  await expect(pending.getByRole('listitem')).toHaveText([/relatorio-teste\.txt\s*43 B/]);
  const copySwitch = comments.getByRole('switch', {
    name: `Adicionar comentário à tarefa principal #${main.number}`,
  });
  await copySwitch.check();
  await comments.getByRole('button', { name: 'Enviar comentário' }).click();

  const sent = comments.getByRole('article', { name: /^Comentário de Ana Admin/ });
  await expect(sent).toContainText('Testei o cadastro; o relatório vai anexo.');
  await expect(sent.getByRole('link', { name: 'Baixar relatorio-teste.txt' })).toBeVisible();
  await expect(sent.getByText(`Também na #${main.number} (principal)`)).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(copySwitch).not.toBeChecked();
  await expectAaContrast(page, 'comments (dark)');
  await page.screenshot({ path: screenshot('comments-followup') });

  // The main task: the same comment, saying where it came from, with the same bytes.
  const onMain = await openPart(page, main.number, 'Comentários');
  const copy = onMain.getByRole('article', { name: /^Comentário de Ana Admin/ });
  await expect(copy).toContainText('Testei o cadastro; o relatório vai anexo.');
  await expect(copy.getByText(`Da #${teste.number} (Teste)`)).toBeVisible();
  expect(
    await download(page, copy.getByRole('link', { name: 'Baixar relatorio-teste.txt' })),
  ).toEqual(bytes);

  // Its Anexos lists the file; its Registro says the comment came from the follow-up.
  const files = await openPart(page, main.number, 'Anexos');
  const file = files.getByRole('listitem').filter({ hasText: 'relatorio-teste.txt' });
  await expect(file).toContainText('43 B');
  await expect(file).toContainText('Ana Admin');
  expect(
    await download(page, file.getByRole('link', { name: 'Baixar relatorio-teste.txt' })),
  ).toEqual(bytes);
  const log = await openPart(page, main.number, 'Registro');
  await expect(log.getByRole('listitem').first()).toContainText(
    `Ana Admin copiou um comentário da #${teste.number} para esta tarefa`,
  );
});

test('a comment mentions someone with @, and its author edits and deletes it', async ({ page }) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const number = await createTask(page, 'Comentários com menção');
  const comments = await openPart(page, number, 'Comentários');
  await expect(comments.getByText('Ninguém comentou ainda.')).toBeVisible();

  const box = comments.getByRole('textbox', { name: 'Escrever um comentário' });
  await box.fill('Pode olhar isso, ');
  await box.pressSequentially('@Már');
  const choices = page.getByRole('listbox', { name: 'Mencionar alguém' });
  await expect(choices.getByRole('option')).toHaveText([marcio.name]);
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue(`Pode olhar isso, @${marcio.name} `);
  await expect(choices).toHaveCount(0);
  await box.pressSequentially('?');
  await page.keyboard.press('Control+Enter');

  const sent = comments.getByRole('article', { name: /^Comentário de Ana Admin/ });
  await expect(sent).toContainText(`Pode olhar isso, @${marcio.name} ?`);
  const stored = await getJson<{ items: { mentions: { id: string }[] }[] }>(
    page,
    `/api/v1/tasks/${number}/comments`,
  );
  expect(stored.items.map((comment) => comment.mentions.map((person) => person.id))).toEqual([
    [marcio.id],
  ]);

  // Edit: the text changes and says it was edited.
  await sent.getByRole('button', { name: 'Editar comentário' }).click();
  const editBox = sent.getByRole('textbox', { name: 'Editar o comentário' });
  await editBox.fill('Texto corrigido.');
  await sent.getByRole('button', { name: 'Salvar' }).click();
  await expect(sent).toContainText('Texto corrigido.');
  await expect(sent).toContainText('editado');

  // Delete: asked first, then gone, also after a reload.
  await sent.getByRole('button', { name: 'Apagar comentário' }).click();
  await sent.getByRole('button', { name: 'Apagar' }).click();
  await expect(comments.getByRole('article')).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: 'Comentários' }).click();
  await expect(page.getByText('Ninguém comentou ainda.')).toBeVisible();
});

test('Anexos uploads, lists, downloads and deletes files, and refuses one over 25 MB', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Anexos da tarefa');
  const files = await openPart(page, number, 'Anexos');
  await expect(files.getByText('Nenhum arquivo nesta tarefa.')).toBeVisible();

  const bytes = Buffer.alloc(2048, 7);
  await files
    .getByLabel('Arquivos para a tarefa')
    .setInputFiles({ name: 'planilha.bin', mimeType: 'application/octet-stream', buffer: bytes });
  const list = files.getByRole('list', { name: 'Arquivos da tarefa' });
  const row = list.getByRole('listitem').filter({ hasText: 'planilha.bin' });
  await expect(row).toContainText('2 KB');
  await expect(row).toContainText('Ana Admin');
  expect(await download(page, row.getByRole('link', { name: 'Baixar planilha.bin' }))).toEqual(
    bytes,
  );

  // Too big: said at once, nothing is sent.
  await files.getByLabel('Arquivos para a tarefa').setInputFiles({
    name: 'video.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.alloc(25 * 1024 * 1024 + 1),
  });
  await expect(files.getByRole('alert')).toHaveText(
    'video.mp4 excede o limite de 25 MB para este tipo de arquivo e não foi enviado.',
  );
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expectAaContrast(page, 'attachments (dark)');
  await page.screenshot({ path: screenshot('attachments') });

  await row.getByRole('button', { name: 'Apagar planilha.bin' }).click();
  await expect(row).toContainText('Apagar este arquivo?');
  await row.getByRole('button', { name: 'Apagar', exact: true }).click();
  await expect(files.getByText('Nenhum arquivo nesta tarefa.')).toBeVisible();
  const stored = await getJson<{ items: unknown[] }>(page, `/api/v1/tasks/${number}/attachments`);
  expect(stored.items).toEqual([]);
});

test('Registro lists what happened, newest first, says "clonada de #N" on a clone and stays live', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const number = await createTask(page, 'Tarefa para clonar');
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  const backlog = board.stages.find((stage) => stage.name === 'Backlog')!;
  const working = board.stages.find((stage) => stage.name === 'Trabalhando')!;
  const clone = await postJson<{ number: number }>(page, `/api/v1/tasks/${number}/clone`, {
    boardId: seed.boardId,
    stageId: backlog.id,
  });

  const log = await openPart(page, clone.number, 'Registro');
  await expect(logSentences(log)).toHaveText([
    new RegExp(`^Clonada de #${number} por Ana Admin`),
    /^Ana Admin criou a tarefa/,
  ]);

  // Live: changes made elsewhere show without a reload, newest on top.
  await postJson(page, `/api/v1/tasks/${clone.number}/move`, { stageId: working.id });
  for (const changes of [{ assigneeIds: [marcio.id] }, { isUrgent: true }]) {
    const patched = await page.request.patch(`/api/v1/tasks/${clone.number}`, { data: changes });
    expect(patched.ok()).toBe(true);
  }
  await expect(logSentences(log)).toHaveText([
    /^Ana Admin marcou como urgente/,
    new RegExp(`^Ana Admin alocou ${marcio.name}`),
    /^Ana Admin moveu de Backlog para Trabalhando/,
    new RegExp(`^Clonada de #${number} por Ana Admin`),
    /^Ana Admin criou a tarefa/,
  ]);

  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'light' } });
  await page.reload();
  await page.getByRole('tab', { name: 'Registro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expectAaContrast(page, 'Registro (light)');
  await page.screenshot({ path: screenshot('task-log-light') });
});

test('a comment someone else writes shows in the open task window without a reload', async ({
  browser,
  page,
}) => {
  await logIn(page, seed.userA);
  const title = 'Comentário ao vivo';
  const number = await createTask(page, title);
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await window.getByRole('tab', { name: 'Comentários' }).click();
  await expect(window.getByText('Ninguém comentou ainda.')).toBeVisible();

  const other = await browser.newContext();
  const marcioPage = await other.newPage();
  await logIn(marcioPage, seed.userB);
  await postJson(marcioPage, `/api/v1/tasks/${number}/comments`, { body: 'Já estou vendo.' });
  await other.close();

  const comment = window.getByRole('article', { name: /^Comentário de Márcio Membro/ });
  await expect(comment).toContainText('Já estou vendo.');
  // Someone else's comment: on the left, and only an admin's Apagar, no Editar.
  await expect(comment.getByRole('button', { name: 'Editar comentário' })).toHaveCount(0);
  await expect(comment.getByRole('button', { name: 'Apagar comentário' })).toBeVisible();
});
