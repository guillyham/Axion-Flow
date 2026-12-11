// Per task Tarefas encadeadas (owner, 2026-12-10: "a per task option, set a stage ongoing and
// remove/add stage"): each step still to be created has a ⋯ menu (Contínua, Mover para cima,
// Mover para baixo, Remover etapa) and "+ Adicionar etapa" closes the list. They change this
// task's chain only: the steps a "Criar em outro quadro" rule creates when one acts on the task,
// else the task's own chain. A Contínua step has no hours, is not missing its estimate, and its
// task is created Contínua. Every change is in the task's Registro. Runs on the isolated e2e
// server and its throwaway database.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { everyStep } from './support/cleanup.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string }[] };
type Followup = { typeId: string; typeName: string; isOngoing: boolean; task: unknown };
type Task = {
  number: number;
  chain: { followups: Followup[] };
  isOngoing: boolean;
  estimateMinutes: number | null;
};
type LogEntry = { type: string; data: Record<string, unknown> };

const dayFromToday = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function boardWith(page: Page, body: Record<string, unknown>, done: string) {
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', body);
  for (const [name, timeBehaviour] of [
    ['Fazendo', 'counting'],
    [done, 'done'],
  ]) {
    await postJson(page, `/api/v1/boards/${created.id}/stages`, { name, timeBehaviour });
  }
  return getJson<Board>(page, `/api/v1/boards/${created.id}`);
}

async function chainRule(page: Page, boardId: string, trigger: string, followups: string[]) {
  const put = await page.request.put(`/api/v1/boards/${boardId}/chain-rules`, {
    data: {
      rules: [
        {
          triggerTypeId: trigger,
          followups: followups.map((id) => ({ typeId: id, maxDurationMinutes: null })),
        },
      ],
    },
  });
  expect(put.ok()).toBe(true);
}

/** The types made here. A type cannot be deleted, so the end hides them from the other specs. */
const madeTypeIds: string[] = [];

async function newType(page: Page, name: string): Promise<string> {
  const { id } = await postJson<{ id: string }>(page, '/api/v1/task-types', { name });
  madeTypeIds.push(id);
  return id;
}

/** Opens a step's ⋯ menu and picks `item` there. */
async function inStepMenu(chain: Locator, type: string, item: string | RegExp) {
  await chain.getByRole('button', { name: `Opções de ${type}` }).click();
  const menu = chain.page().getByRole('menu', { name: `Opções de ${type}` });
  await menu
    .getByRole(item instanceof RegExp ? 'menuitemcheckbox' : 'menuitem', { name: item })
    .click();
  await expect(menu).toHaveCount(0);
}

/** "+ Adicionar etapa": searches the types and picks `name`. */
async function addStep(page: Page, chain: Locator, name: string) {
  await chain.getByRole('button', { name: 'Adicionar uma etapa às tarefas encadeadas' }).click();
  const listbox = page.getByRole('listbox', { name: 'Tipo da etapa', exact: true });
  await expect(listbox).toBeVisible();
  await page.getByRole('combobox', { name: /^Digite para procurar/ }).fill(name);
  await listbox.getByRole('option', { name }).click();
  await expect(listbox).toHaveCount(0);
}

/** The step names after the main task, in order. */
const stepNames = (chain: Locator) => chain.locator('.chain__item .chain__type');

async function logTypes(page: Page, number: number) {
  const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${number}/log`);
  return log.items.map((entry) => entry.type);
}

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

// Also after a failure.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const hide = async (id: string) => {
    const hidden = await page.request.patch(`/api/v1/task-types/${id}`, {
      data: { isHidden: true },
    });
    expect(hidden.ok(), await hidden.text()).toBe(true);
  };
  await everyStep([...madeTypeIds.map((id) => () => hide(id)), () => page.close()]);
});

test('the task’s own chain: move, remove, add and Contínua, for this task only', async ({
  page,
}) => {
  const label = `etapas ${Date.now().toString(36)}`;
  const [own, review, testing, extra] = await Promise.all([
    newType(page, `Análise ${label}`),
    typeId(page, 'Revisar o código'),
    typeId(page, 'Testar funcionalidade'),
    newType(page, `Homologar ${label}`),
  ]);
  const board = await boardWith(page, { name: `Quadro ${label}` }, 'Entregue');
  await chainRule(page, board.id, own, [review, testing]);
  const main = await postTask<Task>(page, {
    boardId: board.id,
    title: 'Cadeia mudada só nesta tarefa',
    typeId: own,
    applyChainRule: true,
  });

  await page.goto(`/tasks/${main.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(stepNames(chain)).toHaveText(['Revisar o código', 'Testar funcionalidade']);

  await inStepMenu(chain, 'Revisar o código', 'Mover para baixo');
  await expect(stepNames(chain)).toHaveText(['Testar funcionalidade', 'Revisar o código']);
  await inStepMenu(chain, 'Revisar o código', 'Remover etapa');
  await expect(stepNames(chain)).toHaveText(['Testar funcionalidade']);
  await addStep(page, chain, `Homologar ${label}`);
  await expect(stepNames(chain)).toHaveText(['Testar funcionalidade', `Homologar ${label}`]);
  await inStepMenu(chain, `Homologar ${label}`, /^Contínua/);
  await expect(chain.locator('.chain__item').last()).toContainText('contínua');

  // Saved on the task, and in its Registro; the board's chain is as it was.
  const saved = await getJson<Task>(page, `/api/v1/tasks/${main.number}`);
  expect(saved.chain.followups.map(({ typeId: id, isOngoing }) => ({ id, isOngoing }))).toEqual([
    { id: testing, isOngoing: false },
    { id: extra, isOngoing: true },
  ]);
  expect(
    (await logTypes(page, main.number)).filter((type) => type === 'task.chain_set'),
  ).toHaveLength(4);
  const other = await postTask<Task>(page, {
    boardId: board.id,
    title: 'Outra tarefa, cadeia do quadro',
    typeId: own,
    applyChainRule: true,
  });
  expect(other.chain.followups.map((followup) => followup.typeId)).toEqual([review, testing]);

  await page.reload();
  await expect(stepNames(chain)).toHaveText(['Testar funcionalidade', `Homologar ${label}`]);
  await screenshots(page, chain, 'own', 'Testar funcionalidade');
});

test('a rule’s steps: removed, added and Contínua on the task, then created that way', async ({
  page,
}) => {
  const label = `regra ${Date.now().toString(36)}`;
  const stem = `Sprint ${label}`;
  const [specType, web, review, testing, extra] = await Promise.all([
    newType(page, `Especificação ${label}`),
    typeId(page, 'Implementação Web'),
    typeId(page, 'Revisar o código'),
    typeId(page, 'Testar funcionalidade'),
    newType(page, `Acompanhar ${label}`),
  ]);
  const spec = await boardWith(page, { name: `Especificação ${label}` }, 'Entregue');
  const sprint = await boardWith(
    page,
    {
      name: `${stem} 161`,
      isSprint: true,
      sprintStartsOn: dayFromToday(-3),
      sprintEndsOn: dayFromToday(8),
    },
    'Feito',
  );
  await chainRule(page, sprint.id, web, [review, testing]);
  await postJson(page, `/api/v1/boards/${spec.id}/automations`, {
    name: 'Especificação pronta → Sprint',
    isEnabled: true,
    triggerStageId: spec.stages.find((stage) => stage.name === 'Entregue')!.id,
    taskTypeId: specType,
    targetMode: 'current_sprint',
    targetNameStem: stem,
    targetBoardId: null,
    createdTypeId: web,
    missingEstimatePolicy: 'create_and_warn',
  });
  const task = await postTask<Task>(page, {
    boardId: spec.id,
    title: 'Especificação com etapas próprias',
    typeId: specType,
  });

  await page.goto(`/tasks/${task.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(stepNames(chain)).toHaveText([
    'Implementação Web',
    'Revisar o código',
    'Testar funcionalidade',
  ]);
  // The rule's own task only has Contínua: it cannot move or go.
  await chain.getByRole('button', { name: 'Opções de Implementação Web' }).click();
  const first = page.getByRole('menu', { name: 'Opções de Implementação Web' });
  await expect(first.getByRole('menuitemcheckbox')).toHaveCount(1);
  await expect(first.getByRole('menuitem')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await inStepMenu(chain, 'Revisar o código', 'Remover etapa');
  await addStep(page, chain, `Acompanhar ${label}`);
  await inStepMenu(chain, `Acompanhar ${label}`, /^Contínua/);
  await expect(stepNames(chain)).toHaveText([
    'Implementação Web',
    'Testar funcionalidade',
    `Acompanhar ${label}`,
  ]);
  // Hours for the two that have them; the Contínua step lacks none.
  const planned: [string, string, string][] = [
    ['Implementação Web', '0200', '02:00'],
    ['Testar funcionalidade', '0030', '00:30'],
  ];
  for (const [type, typed, shown] of planned) {
    const box = page.getByRole('textbox', { name: `Horas de ${type}` });
    await box.click();
    await box.pressSequentially(typed);
    await box.press('Enter');
    await expect(box).toHaveValue(shown);
  }
  await expect(page.getByRole('textbox', { name: `Horas de Acompanhar ${label}` })).toHaveCount(0);
  await expect(page.locator('.planning__missing')).toHaveCount(0);
  await expect(page.locator('.chain__foot strong')).toHaveText('02:30');
  expect(await logTypes(page, task.number)).toContain('task.planned_steps_set');
  await screenshots(page, chain, 'rule', 'Testar funcionalidade');

  // Delivered: the sprint task comes with this task's steps, the last one Contínua.
  const moved = await postJson<{ ruleOffers: { taskNumber: number; automationId: string }[] }>(
    page,
    `/api/v1/tasks/${task.number}/move`,
    { stageId: spec.stages.find((stage) => stage.name === 'Entregue')!.id },
  );
  // The rule asks whoever moved it first (2026-12-10): Criar.
  for (const offer of moved.ruleOffers) {
    await postJson(page, `/api/v1/tasks/${offer.taskNumber}/rule-tasks/${offer.automationId}`, {});
  }
  let createdNumber = 0;
  await expect
    .poll(async () => {
      const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${task.number}/log`);
      const ran = log.items.find((entry) => entry.type === 'board_automation.ran');
      createdNumber = Number(ran?.data.createdTaskNumber ?? 0);
      return createdNumber;
    })
    .toBeGreaterThan(0);
  const created = await getJson<Task>(page, `/api/v1/tasks/${createdNumber}`);
  expect(created.estimateMinutes).toBe(120);
  expect(created.chain.followups.map(({ typeId: id, isOngoing }) => ({ id, isOngoing }))).toEqual([
    { id: testing, isOngoing: false },
    { id: extra, isOngoing: true },
  ]);
});

// Owner, 2026-12-10: a task with no chain is one quiet line, the way to add a first step; adding
// it brings the whole block, title and switch included.
test('a task with no chain is one line until a first step is added', async ({ page }) => {
  const label = `primeira ${Date.now().toString(36)}`;
  await newType(page, `Revisar ${label}`);
  const task = await postTask<Task>(page, { boardId: seed.boardId, title: 'Sem cadeia' });

  await page.goto(`/tasks/${task.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  const add = chain.getByRole('button', { name: 'Adicionar uma etapa às tarefas encadeadas' });
  await expect(add).toHaveText('Adicionar tarefa encadeada');
  await expect(chain.getByRole('heading')).toHaveCount(0);
  await expect(chain.getByRole('switch')).toHaveCount(0);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain.screenshot({
      path: fileURLToPath(new URL(`./screenshots/chain-steps-none-${theme}.png`, import.meta.url)),
    });
  }

  await addStep(page, chain, `Revisar ${label}`);
  await expect(chain.getByRole('heading', { name: 'Tarefas encadeadas' })).toBeVisible();
  await expect(stepNames(chain)).toHaveText([`Revisar ${label}`]);
  await expect(chain.getByRole('switch', { name: 'Tarefas encadeadas ligadas' })).toBeChecked();
});

/** The panel with a step's menu open, dark and light, for the side-by-side with the prototype. */
async function screenshots(page: Page, chain: Locator, name: string, type: string) {
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain.getByRole('button', { name: `Opções de ${type}` }).click();
    const menu = page.getByRole('menu', { name: `Opções de ${type}` });
    await expect(menu).toBeVisible();
    // Below its button, never over the rows (owner report 2026-12-10).
    const button = (await chain.getByRole('button', { name: `Opções de ${type}` }).boundingBox())!;
    const list = (await menu.boundingBox())!;
    expect(list.y).toBeGreaterThanOrEqual(button.y + button.height);
    // The panel and the menu, whichever reaches further down.
    const panel = (await chain.boundingBox())!;
    const bottom = Math.max(panel.y + panel.height, list.y + list.height) + 8;
    await page.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/chain-steps-${name}-${theme}.png`, import.meta.url),
      ),
      clip: {
        x: panel.x - 8,
        y: panel.y - 8,
        width: panel.width + 16,
        height: bottom - panel.y + 8,
      },
    });
    await page.keyboard.press('Escape');
  }
  await setTheme(page, 'dark');
}
