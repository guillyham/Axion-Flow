// What the task screen does now that it looks like the Fluxo prototype (plan V1;
// docs/design/2026-11-29-prototype-audit.md, "Task screen, tab and window"): dates open a pt-BR
// day picker and save, Registro filters by kind, the part tabs count and follow the task live, the
// description saves by itself with "Salvo há …", and the top row copies the link. Projeto, Quadro
// and Tipo in the summary: task-summary-layout.spec.ts.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Task = {
  number: number;
  desiredDueAt: string | null;
  desiredStartAt: string | null;
  description: string | null;
};

const fullDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' });
// dd/mm/aa: the chips show the year (owner request 2026-12-09).
const shortDay = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
});
const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });

/** A day of this month, as the picker names its button and as the chip shows it. */
function dayOfThisMonth(day: number): { button: string; chip: string } {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), day, 12);
  return {
    button: fullDate.format(date),
    chip: `${shortDay.format(date)}, ${weekday.format(date).replace('.', '')}`,
  };
}

async function createTask(page: Page, title: string): Promise<number> {
  return (await postTask<{ number: number }>(page, { boardId: seed.boardId, title })).number;
}

async function readTask(page: Page, number: number): Promise<Task> {
  return getJson<Task>(page, `/api/v1/tasks/${number}`);
}

async function openTab(page: Page, number: number) {
  await page.goto(`/tasks/${number}`);
  return page.getByRole('main').locator('.task-screen');
}

/** Márcio comments on the task from his own session. */
async function commentAsMarcio(browser: Browser, number: number, body: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  await postJson(page, `/api/v1/tasks/${number}/comments`, { body });
  await context.close();
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', taskTabs: [], boardId: null },
  });
  await context.close();
});

test('the due and start dates open a pt-BR day picker; a picked day is saved and shown as "dd/mm/aa, dia"', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Datas pelo calendário');
  const screen = await openTab(page, number);
  const due = dayOfThisMonth(20);
  const start = dayOfThisMonth(10);

  await screen.getByRole('button', { name: 'Entrega desejada: sem data. Definir' }).click();
  const duePicker = screen.getByRole('dialog', { name: 'Escolher a entrega desejada' });
  await expect(duePicker.getByRole('columnheader')).toHaveText(['D', 'S', 'T', 'Q', 'Q', 'S', 'S']);
  await duePicker.getByRole('button', { name: due.button }).click();
  await expect(duePicker).toHaveCount(0);
  await expect(
    screen.getByRole('button', { name: `Entrega desejada: ${due.chip}. Trocar` }),
  ).toHaveText(due.chip);

  await screen.getByRole('button', { name: 'Início desejado: sem data. Definir' }).click();
  await screen
    .getByRole('dialog', { name: 'Escolher o início desejado' })
    .getByRole('button', { name: start.button })
    .click();
  await expect(
    screen.getByRole('button', { name: `Início desejado: ${start.chip}. Trocar` }),
  ).toHaveText(start.chip);

  // Saved as days: a reload shows the same.
  await page.reload();
  await expect(
    screen.getByRole('button', { name: `Entrega desejada: ${due.chip}. Trocar` }),
  ).toBeVisible();
  const saved = await readTask(page, number);
  expect(new Date(saved.desiredDueAt!).getDate()).toBe(20);
  expect(new Date(saved.desiredStartAt!).getDate()).toBe(10);

  // The picker opens on the picked day, and "Tirar a data" clears it.
  await screen.getByRole('button', { name: `Entrega desejada: ${due.chip}. Trocar` }).click();
  const reopened = screen.getByRole('dialog', { name: 'Escolher a entrega desejada' });
  await expect(reopened.getByRole('button', { name: due.button })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await reopened.getByRole('button', { name: 'Tirar a data' }).click();
  await expect(
    screen.getByRole('button', { name: 'Entrega desejada: sem data. Definir' }),
  ).toBeVisible();
  await expect.poll(async () => (await readTask(page, number)).desiredDueAt).toBeNull();
});

test('Registro filters its entries by kind', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Registro com filtros');
  await page.request.patch(`/api/v1/tasks/${number}`, { data: { isUrgent: true } });
  await page.request.post(`/api/v1/tasks/${number}/attachments`, {
    multipart: { file: { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('oi') } },
  });
  const screen = await openTab(page, number);
  await screen.getByRole('tab', { name: /^Registro/ }).click();
  // Registro opens as Árvore; this test reads the list.
  await screen.getByRole('button', { name: 'Lista' }).click();
  const log = screen.getByRole('list', { name: 'Registro' });
  const filters = screen.getByRole('group', { name: 'Mostrar no registro' });
  await expect(filters.getByRole('button')).toHaveText([
    'Tudo',
    'Etapas',
    'Tempo',
    'Comentários',
    'Anexos',
    'Campos',
  ]);
  await expect(filters.getByRole('button', { name: 'Tudo' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(log.getByRole('listitem')).toHaveCount(3);

  await filters.getByRole('button', { name: 'Anexos' }).click();
  await expect(filters.getByRole('button', { name: 'Anexos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(log.getByRole('listitem')).toHaveText([/anexou notas\.txt/]);

  await filters.getByRole('button', { name: 'Campos' }).click();
  await expect(log.getByRole('listitem')).toHaveText([/marcou como urgente/]);

  await filters.getByRole('button', { name: 'Etapas' }).click();
  await expect(log.getByRole('listitem')).toHaveText([/criou a tarefa/]);

  await filters.getByRole('button', { name: 'Comentários' }).click();
  await expect(log.getByRole('listitem')).toHaveText(['Nada deste tipo no registro.']);

  // Time has no backend yet (src/pending/task.ts): Tempo is offered and holds nothing.
  await filters.getByRole('button', { name: 'Tempo' }).click();
  await expect(log.getByRole('listitem')).toHaveText(['Nada deste tipo no registro.']);

  await filters.getByRole('button', { name: 'Tudo' }).click();
  await expect(log.getByRole('listitem')).toHaveCount(3);
});

test('the part tabs count comments, files and log entries, and the counts follow the task live', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Contagens nas partes');
  const screen = await openTab(page, number);
  const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

  // Nothing yet: no pill on Comentários and Anexos; the log has its "criou a tarefa".
  await expect(tab('Comentários')).toHaveText('Comentários');
  await expect(tab('Anexos')).toHaveText('Anexos');
  await expect(tab('Registro')).toHaveText('Registro1');

  // Someone else comments: the count shows here without a reload.
  await commentAsMarcio(browser, number, 'Primeiro comentário');
  await expect(tab('Comentários')).toHaveText('Comentários1');
  await postJson(page, `/api/v1/tasks/${number}/comments`, { body: 'Segundo' });
  await expect(tab('Comentários')).toHaveText('Comentários2');

  // A file: Anexos and Registro count it.
  await page.request.post(`/api/v1/tasks/${number}/attachments`, {
    multipart: { file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') } },
  });
  await expect(tab('Anexos')).toHaveText('Anexos1');
  await expect(tab('Registro')).toHaveText('Registro2');
});

test('the description saves by itself while typing, and the header says "Salvo há …"', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  // It saves 5 minutes after the first change by default (description-autosave, fef62911): the
  // browser's clock is fast-forwarded instead of waiting.
  await page.clock.install();
  const number = await createTask(page, 'Salvamento automático');
  const screen = await openTab(page, number);
  await expect(screen.getByText(/^Salvo (há \d+ segundos?|agora)$/)).toBeVisible();

  // Typing, without leaving the field: nothing is saved yet, then it saves by itself.
  const description = screen.getByRole('textbox', { name: 'Descrição da tarefa' });
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(description).toBeFocused();
  await page.keyboard.type('Escrito sem sair do campo');
  await page.clock.runFor(4 * 60_000);
  expect((await readTask(page, number)).description).toBeNull();
  await page.clock.runFor(60_000);
  await expect
    .poll(async () => (await readTask(page, number)).description)
    .toBe('<p>Escrito sem sair do campo</p>');
  await expect(description).toBeFocused();
  // The header counts from the server's save time: the browser's clock goes back to the real one.
  await page.clock.setSystemTime(new Date());
  await expect(screen.getByText(/^Salvo (há \d+ segundos?|agora)$/)).toBeVisible();

  await page.reload();
  await expect(description).toHaveText('Escrito sem sair do campo');
});

test('the top row copies the task link, and opens the task in its window from the tab', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const number = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Copiar o link',
    assigneeIds: [ana.id],
  }).then((task) => task.number);
  const screen = await openTab(page, number);

  // One person assigned: the avatar and "Você".
  await expect(screen.getByRole('list', { name: 'Alocados' }).getByRole('listitem')).toHaveText([
    new RegExp(ana.name),
  ]);
  await expect(screen.locator('.assignees__name')).toHaveText('Você');

  await screen.getByRole('button', { name: 'Copiar o link da tarefa' }).click();
  await expect(screen.getByRole('button', { name: 'Link copiado' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(new URL(`/tasks/${number}`, page.url()).toString());

  // The window opens from the ⋯ menu (the header has no icon of its own for it).
  await screen.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await page.getByRole('menuitem', { name: 'Abrir em janela' }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}\\?task=${number}$`));
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window).toBeVisible();
  // Neither the tab's header nor the window's has an icon of its own for it.
  await expect(window.getByRole('link', { name: 'Abrir em janela' })).toHaveCount(0);
});
