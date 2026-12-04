// The new-task form built around the board's automations (docs/design/new-task/new-task.html,
// approved by the owner 2026-12-04): both states, dark and light, at 1440×900, beside the mockup's
// frames; picking the type by keyboard picks the flow; the chain's steps with person and hours go
// with the task; Criar e começar outra; the urgent flag; files and dates; the rich-text
// description reaching the task screen; and no script surviving in a description.
//
// The spec works on a sprint board of its own with a chain rule and a "Criar em outro quadro"
// rule, so the other specs' board keeps no rule. It puts back the types it changes.
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrast } from './support/contrast.js';
import { pickIn, pickerField } from './support/pickers.js';
import { getJson, logIn, people, postJson, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/new-task/${name}.png`, import.meta.url));
const mockup = pathToFileURL(
  fileURLToPath(new URL('../../../docs/design/new-task/new-task.html', import.meta.url)),
).href;

type Board = { id: string; stages: { id: string; name: string }[] };
type Task = {
  number: number;
  title: string;
  typeId: string | null;
  isUrgent: boolean;
  estimateMinutes: number | null;
  description: string | null;
  desiredStartAt: string | null;
  desiredDueAt: string | null;
  chain: {
    followups: {
      typeName: string;
      maxDurationMinutes: number | null;
      plannedAssignee?: { id: string; name: string };
    }[];
  };
};

const BOARD_NAME = 'Sprint Fluxo e2e';
let board: Board;
let types: { web: string; review: string; testing: string; analysis: string };
type TypeFields = { standardEffortMinutes: number; workKind: string | null };
/** The two shared types' fields as they were, put back after the spec. */
let typesBefore: { web: TypeFields; testing: TypeFields };

async function typeFields(page: Page, id: string): Promise<TypeFields> {
  const { items } = await getJson<{ items: (TypeFields & { id: string })[] }>(
    page,
    '/api/v1/task-types',
  );
  const { standardEffortMinutes, workKind } = items.find((type) => type.id === id)!;
  return { standardEffortMinutes, workKind };
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

async function patchType(page: Page, id: string, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch(`/api/v1/task-types/${id}`, { data });
  expect(res.ok(), `PATCH type → ${res.status()} ${await res.text()}`).toBe(true);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  types = {
    web: await typeId(page, 'Implementação Web'),
    review: await typeId(page, 'Revisar o código'),
    testing: await typeId(page, 'Testar funcionalidade'),
    analysis: await typeId(page, 'Analisar requisitos'),
  };
  board = await postJson<Board>(page, '/api/v1/boards', {
    name: BOARD_NAME,
    isSprint: true,
    sprintStartsOn: '2026-12-01',
    sprintEndsOn: '2026-12-12',
    memberIds: [marcio.id],
  });
  // A second column, for the test that creates the task in a column other than the first.
  await postJson(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Fazendo',
    timeBehaviour: 'counting',
  });
  board = await getJson<Board>(page, `/api/v1/boards/${board.id}`);
  const rules = await page.request.put(`/api/v1/boards/${board.id}/chain-rules`, {
    data: {
      rules: [
        {
          triggerTypeId: types.web,
          followups: [
            { typeId: types.review, maxDurationMinutes: 60 },
            { typeId: types.testing, maxDurationMinutes: null },
          ],
        },
      ],
    },
  });
  expect(rules.ok()).toBe(true);
  await postJson(page, `/api/v1/boards/${board.id}/automations`, {
    name: 'Análise pronta',
    isEnabled: true,
    triggerStageId: board.stages[0]!.id,
    taskTypeId: types.analysis,
    targetMode: 'fixed_board',
    targetNameStem: null,
    targetBoardId: seed.boardId,
    createdTypeId: types.web,
    missingEstimatePolicy: 'create_and_warn',
  });
  typesBefore = {
    web: await typeFields(page, types.web),
    testing: await typeFields(page, types.testing),
  };
  await patchType(page, types.web, { standardEffortMinutes: 480 });
  await patchType(page, types.testing, { workKind: 'test' });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Leave the shared types and the seed user's theme as the other specs expect them.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await patchType(page, types.web, typesBefore.web);
  await patchType(page, types.testing, typesBefore.testing);
  await setTheme(page, 'dark');
  await page.request.patch('/api/v1/me/preferences', { data: { boardId: seed.boardId } });
  await page.close();
});

/** The form from the top bar's Nova tarefa, on the spec's board. */
async function openForm(page: Page): Promise<Locator> {
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

async function taskTitled(page: Page, title: string): Promise<Task> {
  const search = encodeURIComponent(title);
  const path = `/api/v1/tasks?boardId=${board.id}&search=${search}&limit=100`;
  const { items } = await getJson<{ items: { number: number; title: string }[] }>(page, path);
  const found = items.find((task) => task.title === title);
  expect(found, `task "${title}"`).toBeTruthy();
  return getJson<Task>(page, `/api/v1/tasks/${found!.number}`);
}

/** Picks the type in "Qual o trabalho?" by keyboard: search, then Enter. */
async function chooseType(form: Locator, name: string): Promise<void> {
  const search = form.getByRole('combobox', { name: 'Buscar tipo' });
  await search.fill(name);
  await search.press('Enter');
  await expect(form.getByRole('heading', { name: 'Fluxo' })).toBeVisible();
}

/** Our dialog beside the mockup's frame, at the same width, for the side-by-side check. */
async function besideMockup(
  page: Page,
  form: Locator,
  frame: number,
  theme: 'dark' | 'light',
  name: string,
): Promise<void> {
  await form.screenshot({ path: screenshot(`${name}-ours`) });
  const design = await page.context().newPage();
  await design.setViewportSize({ width: 1440, height: 900 });
  await design.goto(theme === 'light' ? `${mockup}#light` : mockup);
  await design
    .locator('.dialog')
    .nth(frame)
    .screenshot({ path: screenshot(`${name}-mockup`) });
  const asDataUrl = async (path: string) =>
    `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
  await design.setViewportSize({ width: 2060, height: 900 });
  await design.setContent(
    `<body style="margin:0;padding:16px;display:flex;gap:16px;align-items:flex-start;background:gray">
      <img src="${await asDataUrl(screenshot(`${name}-mockup`))}" style="width:1000px">
      <img src="${await asDataUrl(screenshot(`${name}-ours`))}" style="width:1000px">
    </body>`,
  );
  await design.screenshot({ path: screenshot(name), fullPage: true });
  await design.close();
}

test('both states, dark and light, beside the mockup', async ({ page }) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const form = await openForm(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    // Before a type: Fluxo asks for the work and lists the types with the path each follows.
    const title = form.getByRole('textbox', { name: 'Título da tarefa' });
    await expect(title).toBeFocused();
    await title.fill('Erro ao exportar boletos em lote');
    await form.getByRole('button', { name: 'Urgente' }).click();
    await expect(form.getByRole('heading', { name: 'Qual o trabalho?' })).toBeVisible();
    const choices = form.getByRole('listbox', { name: 'Tipos de tarefa' }).getByRole('option');
    const web = choices.filter({ hasText: /^Implementação Web/ });
    await expect(web).toContainText('Implementação Web3 passos');
    const analysis = choices.filter({ hasText: /^Analisar requisitos/ });
    await expect(analysis).toContainText('Analisar requisitoscria em outro quadro');
    await expect(analysis).toContainText(`Implementação Web em ${seed.boardName}`);
    await expect(form.getByRole('button', { name: 'Criar tarefa' })).toBeDisabled();
    await expectAaContrast(page, `new-task form before a type (${theme})`);
    await page.screenshot({ path: screenshot(`before-type-${theme}`) });
    await besideMockup(page, form, 1, theme, `compare-before-type-${theme}`);

    // The type picked by keyboard; this task's hours come from its standard effort.
    await title.fill('Cadastro de cupons de indicação');
    await form.getByRole('button', { name: 'Urgente' }).click();
    await chooseType(form, 'Implementação');
    await expect(form.getByRole('textbox', { name: 'Estimativa' })).toHaveValue('8:00');
    await pickIn(form, 'Projeto', 'V7.1 build 2');
    await form.getByRole('switch', { name: 'Seguir a automação' }).click();
    await form.getByRole('button', { name: 'Quem faz Revisar o código: ninguém ainda' }).click();
    await form.getByRole('radio', { name: new RegExp(`${marcio.name}$`) }).click();
    await expect(
      form.getByRole('button', { name: `Quem faz Revisar o código: ${marcio.name}` }),
    ).toBeVisible();
    const flow = form.getByRole('complementary', { name: 'Fluxo da tarefa' });
    await expect(flow.locator('.flow-total')).toContainText('Nesta sprint agora8h');
    await expect(flow.locator('.flow-total')).toContainText('Nos passos seguintes1h');
    await expect(flow.getByText('Falta a estimativa do passo 3.')).toBeVisible();
    await expectAaContrast(page, `new-task form with the flow (${theme})`);
    await page.screenshot({ path: screenshot(`flow-${theme}`) });
    await besideMockup(page, form, 0, theme, `compare-flow-${theme}`);

    // No Descartar (owner, 2026-11-28): × closes the form, Esc too.
    await expect(form.getByRole('button', { name: 'Descartar' })).toHaveCount(0);
    await form.getByRole('button', { name: 'Fechar' }).click();
    await expect(form).toHaveCount(0);
  }
});

test('the chain’s steps go with the task, each with its person and hours', async ({ page }) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Fluxo com passos');
  await chooseType(form, 'Implementação');
  await form.getByRole('switch', { name: 'Seguir a automação' }).click();
  await form.getByRole('button', { name: 'Quem faz Revisar o código: ninguém ainda' }).click();
  await form.getByRole('radio', { name: new RegExp(`${marcio.name}$`) }).click();
  await expect(
    form.getByRole('button', { name: `Quem faz Revisar o código: ${marcio.name}` }),
  ).toBeVisible();
  await form.getByRole('textbox', { name: 'Horas de Testar funcionalidade' }).fill('230');
  await form.getByRole('textbox', { name: 'Horas de Testar funcionalidade' }).blur();
  await expect(form.getByText('À parte (teste)')).toBeVisible();

  await form.getByRole('textbox', { name: 'Título da tarefa' }).press('Control+Enter');
  await expect(form).toHaveCount(0);
  await expect(page.getByText(/^Tarefa #\d+ criada\.$/)).toBeVisible();

  const task = await taskTitled(page, 'Fluxo com passos');
  expect(task.estimateMinutes).toBe(480);
  expect(task.chain.followups).toEqual([
    expect.objectContaining({
      typeName: 'Revisar o código',
      maxDurationMinutes: 60,
      plannedAssignee: { id: marcio.id, name: marcio.name },
    }),
    expect.objectContaining({ typeName: 'Testar funcionalidade', maxDurationMinutes: 150 }),
  ]);
});

test('without the automation the task is created alone; another board’s rule only shows', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Sem seguir o fluxo');
  await chooseType(form, 'Implementação');
  await expect(form.getByRole('switch', { name: 'Seguir a automação' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(form.getByText('Desligado: os 2 passos seguintes não serão criados.')).toBeVisible();

  // A type a "Criar em outro quadro" rule acts on lists what it creates, without a switch to use.
  await pickIn(form, 'Tipo', 'Analisar requisitos');
  const steps = form.getByRole('list', { name: 'Passos' }).getByRole('listitem');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(1)).toContainText(`Implementação Webem ${seed.boardName}`);
  await expect(form.getByRole('switch', { name: 'Seguir a automação' })).toBeDisabled();
  await expect(form.getByRole('button', { name: 'Ver em Automações' })).toBeVisible();

  await pickIn(form, 'Tipo', 'Implementação Web');
  await form.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(form).toHaveCount(0);
  expect((await taskTitled(page, 'Sem seguir o fluxo')).chain.followups).toEqual([]);
});

test('Criar e começar outra keeps the form open, cleared, on the same board and type', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  const title = form.getByRole('textbox', { name: 'Título da tarefa' });

  await title.fill('Primeira da série');
  await chooseType(form, 'Revisar o código');
  await form.getByRole('textbox', { name: 'Descrição' }).click();
  await page.keyboard.type('Só na primeira');
  await form.getByRole('button', { name: 'Criar e começar outra' }).click();

  await expect(form.getByText(/^Tarefa #\d+ criada\.$/)).toBeVisible();
  const first = await taskTitled(page, 'Primeira da série');
  await expect(form.getByText(`Tarefa #${first.number} criada.`)).toBeVisible();
  await expect(title).toHaveValue('');
  await expect(title).toBeFocused();
  await expect(pickerField(form, 'Tipo')).toHaveText('Revisar o código');
  await expect(pickerField(form, 'Quadro')).toHaveText(BOARD_NAME);
  await expect(form.getByRole('textbox', { name: 'Descrição' })).toHaveText('');

  await title.fill('Segunda da série');
  await form.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(form).toHaveCount(0);

  const second = await taskTitled(page, 'Segunda da série');
  expect(first).toMatchObject({ typeId: types.review, description: '<p>Só na primeira</p>' });
  expect(second).toMatchObject({ typeId: types.review, description: null });
});

test('the flag beside the title makes the new task urgent', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Urgente pelo formulário');
  await chooseType(form, 'Revisar o código');

  const flag = form.getByRole('button', { name: 'Urgente' });
  await expect(flag).toHaveAttribute('aria-pressed', 'false');
  await flag.click();
  await expect(flag).toHaveAttribute('aria-pressed', 'true');
  await form.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(form).toHaveCount(0);

  expect((await taskTitled(page, 'Urgente pelo formulário')).isUrgent).toBe(true);
});

test('files, both dates and the column go with the new task', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Com arquivos e datas');
  await pickIn(form, 'Etapa', board.stages[1]!.name);
  await chooseType(form, 'Revisar o código');

  // Two files picked through "escolha", one taken off again before creating.
  await form.locator('input[type="file"]').setInputFiles([
    { name: 'escopo.txt', mimeType: 'text/plain', buffer: Buffer.from('o que fazer') },
    { name: 'rascunho.txt', mimeType: 'text/plain', buffer: Buffer.from('não vai') },
  ]);
  const files = form.getByRole('list', { name: 'Anexos' });
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await files.getByRole('button', { name: 'Tirar rascunho.txt' }).click();
  await expect(files.getByRole('listitem')).toHaveText([/escopo\.txt/]);

  // The days, in step 1, with the task screen's day picker.
  await form.getByRole('button', { name: 'Início desejado: sem data. Definir' }).click();
  await form
    .getByRole('dialog', { name: 'Escolher o início desejado' })
    .getByRole('button', { name: /^10 de / })
    .click();
  await form.getByRole('button', { name: 'Entrega desejada: sem data. Definir' }).click();
  await form
    .getByRole('dialog', { name: 'Escolher a entrega desejada' })
    .getByRole('button', { name: /^20 de / })
    .click();
  await expect(form.getByRole('button', { name: /^Início desejado: 10\// })).toBeVisible();
  await expect(form.getByRole('button', { name: /^Entrega desejada: 20\// })).toBeVisible();
  await expectAaContrast(page, 'new-task form with files and dates (dark)');
  await page.screenshot({ path: screenshot('files-dates') });

  await form.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(form).toHaveCount(0);

  const task = await taskTitled(page, 'Com arquivos e datas');
  expect(task.desiredStartAt).toMatch(/-10T/);
  expect(task.desiredDueAt).toMatch(/-20T/);
  const shown = await getJson<{ stageId: string }>(page, `/api/v1/tasks/${task.number}`);
  expect(shown.stageId).toBe(board.stages[1]!.id);
  const attachments = await getJson<{ items: { fileName: string }[] }>(
    page,
    `/api/v1/tasks/${task.number}/attachments`,
  );
  expect(attachments.items.map((file) => file.fileName)).toEqual(['escopo.txt']);
});

test('a rich-text description saves and shows the same on the task screen', async ({ page }) => {
  await logIn(page, seed.userA);
  const form = await openForm(page);
  // The explicit custom foreground below is intended for a light description surface.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill('Descrição formatada');
  await chooseType(form, 'Revisar o código');

  const editor = form.getByRole('textbox', { name: 'Descrição' });
  const toolbar = form.getByRole('toolbar', { name: 'Formatação da descrição' });
  await editor.click();
  await toolbar.getByRole('combobox', { name: 'Estilo do texto' }).selectOption('Título 2');
  await page.keyboard.type('Objetivo');
  await page.keyboard.press('Enter');
  await toolbar.getByRole('button', { name: 'Negrito' }).click();
  await page.keyboard.type('Importante');
  await toolbar.getByRole('button', { name: 'Negrito' }).click();
  await page.keyboard.type(' e normal');
  await page.keyboard.press('Enter');
  await toolbar.getByRole('button', { name: 'Lista com marcadores' }).click();
  await page.keyboard.type('primeiro item');
  // A custom text colour, through the shared picker.
  await page.keyboard.press('Shift+Home');
  await toolbar.getByRole('button', { name: 'Cor do texto' }).click();
  const colors = page.getByRole('dialog', { name: 'Cor do texto', exact: true });
  await colors.getByRole('textbox', { name: 'Cor hexadecimal' }).fill('#B91C1C');
  await colors.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(editor.locator('h2')).toHaveText('Objetivo');
  await form.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(form).toHaveCount(0);

  const task = await taskTitled(page, 'Descrição formatada');
  expect(task.description).toBe(
    '<h2>Objetivo</h2><p><strong>Importante</strong> e normal</p>' +
      '<ul><li><p><span style="color:#b91c1c">primeiro item</span></p></li></ul>',
  );

  // The task screen's Descrição is the same editor, showing the same.
  await page.goto(`/tasks/${task.number}`);
  const shown = page.getByRole('main').getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(shown.locator('h2')).toHaveText('Objetivo');
  await expect(shown.locator('strong')).toHaveText('Importante');
  await expect(shown.locator('li')).toHaveText('primeiro item');
  await expect(shown.locator('li span')).toHaveCSS('color', /^rgb/);
});

test('no script survives in a description: not saved, not run on the task screen', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const attack =
    '<p>oi</p><script>window.__pwned = 1</script>' +
    '<p><img src="x" onerror="window.__pwned = 2"><a href="javascript:window.__pwned = 3">clique</a></p>';
  const created = await postJson<{ number: number; description: string }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Tentativa de script',
    description: attack,
  });
  expect(created.description).toBe(
    '<p>oi</p><p><a rel="noopener noreferrer nofollow" target="_blank">clique</a></p>',
  );

  await page.goto(`/tasks/${created.number}`);
  const shown = page.getByRole('main').getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(shown).toContainText('oi');
  await shown.getByText('clique').click();
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(
    page.locator('script:not([src]):not([type])').filter({ hasText: '__pwned' }),
  ).toHaveCount(0);
  await expect(shown.locator('img')).toHaveCount(0);
});
