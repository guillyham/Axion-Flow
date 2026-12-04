// Every trigger and action added in batch 1 (plan 2026-12-03), end to end: the rule is built in the
// Eu › Automações builder as Ana, the triggering thing is done through the API (by Ana or by
// Márcio, in his own browser context), and the worker's effect is read back from the API.
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  getJson,
  logIn,
  people,
  type Person,
  postJson,
  postTask,
  seed,
} from './support/session.js';

type Board = { id: string; stages: Record<string, string> };
type Task = { id: string; number: number };

let ana: Person;
let marcio: Person;
/** Márcio's browser contexts, closed after each test. */
const otherContexts: BrowserContext[] = [];

/** A board both people are on, with columns named after this test so pickers find one each. */
async function boardFor(page: Page, label: string): Promise<Board> {
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Regras e2e ${label}`,
    memberIds: [marcio.id],
  });
  const stages: Record<string, string> = {};
  for (const [name, timeBehaviour, isAborted] of [
    ['Fazendo', 'counting', false],
    ['Esperando', 'paused', false],
    ['Feito', 'done', false],
    ['Cancelado', 'done', true],
  ] as const) {
    const stage = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
      name: `${name} ${label}`,
      timeBehaviour,
      isAborted,
    });
    stages[name] = stage.id;
  }
  return { id: board.id, stages };
}

async function asMarcio(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  otherContexts.push(context);
  const page = await context.newPage();
  await logIn(page, seed.userB);
  return page;
}

async function send(page: Page, method: 'patch' | 'put', path: string, data: unknown) {
  const response = await page.request[method](path, { data });
  expect(response.ok(), `${method} ${path} → ${await response.text()}`).toBe(true);
}

/** Picks `name` in the builder's searchable field labelled `label` ("Coluna", "Pessoa"). */
async function pick(page: Page, scope: Locator, label: string, name: string) {
  await scope.getByRole('combobox', { name: label }).first().click();
  await page.getByRole('combobox', { name: /^Digite para procurar/ }).fill(name);
  await page
    .getByRole('listbox', { name: label })
    .getByRole('option', { name: new RegExp(`^${name}`) })
    .first()
    .click();
}

type ActionStep = { kind: string; fill?: (action: Locator) => Promise<void> };

/** Builds and saves a rule in Eu › Automações, as the person logged in on `page`. */
async function buildRule(
  page: Page,
  rule: {
    name: string;
    trigger: string;
    by?: string;
    column?: string;
    actions: ActionStep[];
  },
) {
  await page.goto('/eu');
  await page.getByRole('tab', { name: 'Automações', exact: true }).click();
  await page.getByRole('button', { name: 'Nova automação', exact: true }).click();
  const form = page.getByRole('form', { name: 'Editar automação' });
  await form.getByLabel('Nome da automação').fill(rule.name);
  // The radio itself is visually hidden inside its tile; people click the tile.
  await form
    .locator('label')
    .filter({ has: page.getByRole('radio', { name: rule.trigger, exact: true }) })
    .click();
  await expect(form.getByRole('radio', { name: rule.trigger, exact: true })).toBeChecked();
  if (rule.by)
    await form.getByRole('combobox', { name: 'Por', exact: true }).selectOption({ label: rule.by });
  if (rule.column) await pick(page, form, 'Coluna', rule.column);
  for (const [index, step] of rule.actions.entries()) {
    await form.getByRole('button', { name: 'Adicionar ação', exact: true }).click();
    await page.getByRole('menuitem', { name: step.kind, exact: true }).click();
    const action = form.getByRole('listitem', { name: `Ação ${index + 1}` });
    if (step.fill) await step.fill(action);
  }
  await form.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('article', { name: rule.name })).toBeVisible();
}

const urgent: ActionStep = { kind: 'Marcar como urgente' };
const comment = (body: string): ActionStep => ({
  kind: 'Comentar',
  fill: (action) => action.getByLabel('Comentário').fill(body),
});

async function isUrgent(page: Page, task: Task): Promise<boolean> {
  return (await getJson<{ isUrgent: boolean }>(page, `/api/v1/tasks/${task.number}`)).isUrgent;
}

async function newTask(page: Page, board: Board, body: object = {}): Promise<Task> {
  return postTask<Task>(page, { boardId: board.id, title: 'Tarefa', ...body });
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  ({ ana, marcio } = await people(page));
  // Each test starts with no rules of Ana's, so earlier tests' rules cannot act here.
  const { items } = await getJson<{ items: { id: string }[] }>(page, '/api/v1/me/automations');
  for (const rule of items) await page.request.delete(`/api/v1/me/automations/${rule.id}`);
});

test.afterEach(async () => {
  for (const context of otherContexts.splice(0)) await context.close();
});

test.describe('triggers', () => {
  test('Tarefa criada', async ({ page }) => {
    const board = await boardFor(page, 'criada');
    await buildRule(page, { name: 'Ao criar', trigger: 'Tarefa criada', actions: [urgent] });
    const task = await newTask(page, board);
    await expect.poll(() => isUrgent(page, task)).toBe(true);
  });

  test('Entrar na coluna…, by someone else', async ({ page, browser }) => {
    const board = await boardFor(page, 'coluna');
    await buildRule(page, {
      name: 'Ao entrar em Fazendo',
      trigger: 'Entrar na coluna…',
      by: 'qualquer pessoa',
      column: 'Fazendo coluna',
      actions: [urgent],
    });
    const task = await newTask(page, board, { assigneeIds: [ana.id] });
    const other = await asMarcio(browser);
    await postJson(other, `/api/v1/tasks/${task.number}/move`, {
      stageId: board.stages.Esperando,
    });
    expect(await isUrgent(page, task)).toBe(false);
    await postJson(other, `/api/v1/tasks/${task.number}/move`, { stageId: board.stages.Fazendo });
    await expect.poll(() => isUrgent(page, task)).toBe(true);
  });

  // A finished task's fields are locked until reopened; comments still go on, so the rule comments.
  for (const [trigger, stage] of [
    ['Tarefa entregue', 'Feito'],
    ['Tarefa abortada', 'Cancelado'],
  ] as const)
    test(trigger, async ({ page }) => {
      const board = await boardFor(page, trigger);
      await buildRule(page, { name: trigger, trigger, actions: [comment('Terminou')] });
      const task = await newTask(page, board, { assigneeIds: [ana.id] });
      await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: board.stages[stage] });
      await expect
        .poll(async () => (await commentsOf(page, task)).map((entry) => entry.body))
        .toEqual(['Terminou']);
    });

  test('Tarefa reaberta', async ({ page }) => {
    const board = await boardFor(page, 'reaberta');
    await buildRule(page, {
      name: 'Ao reabrir',
      trigger: 'Tarefa reaberta',
      actions: [
        { kind: 'Comentar', fill: (action) => action.getByLabel('Comentário').fill('Voltou') },
      ],
    });
    const task = await newTask(page, board, { assigneeIds: [ana.id] });
    await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: board.stages.Feito });
    await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: board.stages.Esperando });
    await expect
      .poll(async () => (await commentsOf(page, task)).map((comment) => comment.body))
      .toEqual(['Voltou']);
  });

  test('Atribuída a mim, by someone else', async ({ page, browser }) => {
    const board = await boardFor(page, 'atribuida');
    await buildRule(page, {
      name: 'Quando me passam',
      trigger: 'Atribuída a mim',
      by: 'outra pessoa',
      actions: [urgent],
    });
    const other = await asMarcio(browser);
    const task = await newTask(other, board);
    await send(other, 'patch', `/api/v1/tasks/${task.number}`, { assigneeIds: [ana.id] });
    await expect.poll(() => isUrgent(page, task)).toBe(true);
  });

  test('Me mencionarem', async ({ page, browser }) => {
    const board = await boardFor(page, 'mencao');
    await buildRule(page, {
      name: 'Quando me chamam',
      trigger: 'Me mencionarem',
      actions: [urgent],
    });
    const other = await asMarcio(browser);
    const task = await newTask(other, board);
    await postJson(other, `/api/v1/tasks/${task.number}/comments`, {
      body: '@Ana veja',
      mentions: [ana.id],
    });
    await expect.poll(() => isUrgent(page, task)).toBe(true);
  });

  test('Comentarem, by someone else, on a task of mine', async ({ page, browser }) => {
    const board = await boardFor(page, 'comentario');
    await buildRule(page, {
      name: 'Quando comentam',
      trigger: 'Comentarem',
      by: 'outra pessoa',
      actions: [urgent],
    });
    const task = await newTask(page, board, { assigneeIds: [ana.id] });
    const other = await asMarcio(browser);
    await postJson(other, `/api/v1/tasks/${task.number}/comments`, { body: 'Oi', mentions: [] });
    await expect.poll(() => isUrgent(page, task)).toBe(true);
  });
});

async function commentsOf(page: Page, task: Task) {
  return (
    await getJson<{ items: { body: string; author: { id: string } }[] }>(
      page,
      `/api/v1/tasks/${task.number}/comments`,
    )
  ).items;
}

async function assigneeIds(page: Page, task: Task): Promise<string[]> {
  const detail = await getJson<{ assignees: { id: string }[] }>(
    page,
    `/api/v1/tasks/${task.number}`,
  );
  return detail.assignees.map((person) => person.id).sort();
}

test.describe('actions, on Tarefa criada', () => {
  test('Mover para a coluna', async ({ page }) => {
    const board = await boardFor(page, 'mover');
    await buildRule(page, {
      name: 'Já para Esperando',
      trigger: 'Tarefa criada',
      actions: [
        {
          kind: 'Mover para a coluna',
          fill: (action) => pick(page, action, 'Coluna', 'Esperando mover'),
        },
      ],
    });
    const task = await newTask(page, board);
    await expect
      .poll(
        async () =>
          (await getJson<{ stageId: string }>(page, `/api/v1/tasks/${task.number}`)).stageId,
      )
      .toBe(board.stages.Esperando);
  });

  test('Atribuir and Tirar responsável', async ({ page }) => {
    const board = await boardFor(page, 'pessoas');
    await buildRule(page, {
      name: 'Passar para o Márcio',
      trigger: 'Tarefa criada',
      actions: [
        { kind: 'Atribuir', fill: (action) => pick(page, action, 'Pessoa', marcio.name) },
        { kind: 'Tirar responsável', fill: (action) => pick(page, action, 'Pessoa', ana.name) },
      ],
    });
    const task = await newTask(page, board, { assigneeIds: [ana.id] });
    await expect.poll(() => assigneeIds(page, task)).toEqual([marcio.id]);
  });

  test('Seguir a tarefa', async ({ page, browser }) => {
    const board = await boardFor(page, 'seguir');
    await buildRule(page, {
      name: 'Seguir o que me passam',
      trigger: 'Atribuída a mim',
      by: 'outra pessoa',
      actions: [{ kind: 'Seguir a tarefa' }],
    });
    const other = await asMarcio(browser);
    const task = await newTask(other, board, { assigneeIds: [ana.id] });
    await expect
      .poll(async () => {
        const { items } = await getJson<{ items: { userId: string }[] }>(
          page,
          `/api/v1/tasks/${task.number}/followers`,
        );
        return items.map((follower) => follower.userId);
      })
      .toContain(ana.id);
  });

  test('Tirar a urgência', async ({ page }) => {
    const board = await boardFor(page, 'urgencia');
    await buildRule(page, {
      name: 'Nada é urgente',
      trigger: 'Tarefa criada',
      actions: [{ kind: 'Tirar a urgência' }],
    });
    const task = await newTask(page, board, { isUrgent: true });
    await expect.poll(() => isUrgent(page, task)).toBe(false);
  });

  test('Definir o prazo', async ({ page }) => {
    const board = await boardFor(page, 'prazo');
    await buildRule(page, {
      name: 'Prazo em dois dias',
      trigger: 'Tarefa criada',
      actions: [
        { kind: 'Definir o prazo', fill: (action) => action.getByLabel('Dias depois').fill('2') },
      ],
    });
    const task = await newTask(page, board);
    await expect
      .poll(async () => {
        const detail = await getJson<{ desiredDueAt: string | null }>(
          page,
          `/api/v1/tasks/${task.number}`,
        );
        return detail.desiredDueAt;
      })
      .not.toBeNull();
  });

  test('Comentar', async ({ page }) => {
    const board = await boardFor(page, 'comentar');
    await buildRule(page, {
      name: 'Deixar um lembrete',
      trigger: 'Tarefa criada',
      actions: [
        {
          kind: 'Comentar',
          fill: (action) => action.getByLabel('Comentário').fill('Lembrar do changelog'),
        },
      ],
    });
    const task = await newTask(page, board);
    await expect
      .poll(async () => (await commentsOf(page, task)).map((comment) => comment.author.id))
      .toEqual([ana.id]);
  });

  test('Avisar a mim, shown in the bell with the rule name', async ({ page, browser }) => {
    const board = await boardFor(page, 'avisar');
    await buildRule(page, {
      name: 'Me avise de menções',
      trigger: 'Me mencionarem',
      actions: [{ kind: 'Avisar a mim' }],
    });
    const other = await asMarcio(browser);
    const task = await newTask(other, board);
    await postJson(other, `/api/v1/tasks/${task.number}/comments`, {
      body: '@Ana olha',
      mentions: [ana.id],
    });
    await expect
      .poll(async () => {
        const { items } = await getJson<{
          items: { kind: string; automation: { name: string } | null }[];
        }>(page, '/api/v1/notifications');
        return items.find((item) => item.kind === 'automation')?.automation?.name ?? null;
      })
      .toBe('Me avise de menções');
  });

  test('Dar play and Pausar run my own timer', async ({ page, browser }) => {
    const board = await boardFor(page, 'timer');
    await buildRule(page, {
      name: 'Começar o que me passam',
      trigger: 'Atribuída a mim',
      by: 'outra pessoa',
      actions: [{ kind: 'Dar play' }],
    });
    await buildRule(page, {
      name: 'Pausar ao comentar',
      trigger: 'Comentarem',
      actions: [{ kind: 'Pausar' }],
    });
    const other = await asMarcio(browser);
    const task = await newTask(other, board, { assigneeIds: [ana.id] });
    const runningNumber = async () =>
      (await getJson<{ running: { taskNumber: number } | null }>(page, '/api/v1/me/timer')).running
        ?.taskNumber ?? null;
    await expect.poll(runningNumber).toBe(task.number);
    await postJson(page, `/api/v1/tasks/${task.number}/comments`, {
      body: 'Parando',
      mentions: [],
    });
    await expect.poll(runningNumber).toBeNull();
  });

  test('Tirar tags', async ({ page }) => {
    const board = await boardFor(page, 'tags');
    const tag = await postJson<{ id: string; name: string }>(page, '/api/v1/tags', {
      name: 'Tirar ao comentar',
    });
    await buildRule(page, {
      name: 'Limpar a tag',
      trigger: 'Comentarem',
      actions: [
        {
          kind: 'Tirar tags',
          fill: async (action) => {
            await action.getByRole('button', { name: 'Adicionar tag', exact: true }).click();
            await page.getByRole('option', { name: tag.name, exact: true }).click();
            await page.getByRole('combobox', { name: /Buscar tag/ }).press('Escape');
          },
        },
      ],
    });
    const task = await newTask(page, board);
    await send(page, 'put', `/api/v1/tasks/${task.number}/tags`, { tagIds: [tag.id] });
    await postJson(page, `/api/v1/tasks/${task.number}/comments`, { body: 'Pronto', mentions: [] });
    await expect
      .poll(
        async () => (await getJson<{ tags: unknown[] }>(page, `/api/v1/tasks/${task.number}`)).tags,
      )
      .toEqual([]);
  });
});
