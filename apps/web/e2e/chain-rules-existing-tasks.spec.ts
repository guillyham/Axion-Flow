// A board's Tarefas seguintes rule reaches the tasks that exist already (owner, 2026-12-11), as
// Criar em outro quadro does: a board admin saves the rule in Automações, Salvar says how many tasks
// it changes, and each task shows the new steps and, in its Registro, who saved the rule. Steps
// changed on one task stay, and a rule deleted takes its steps away. Runs on the isolated e2e server
// and its throwaway database, with the worker that brings the tasks in line.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { everyStep } from './support/cleanup.js';
import { pickIn } from './support/pickers.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Task = { number: number; chain: { followups: { typeName: string }[] } };

/** The type made here. A type cannot be deleted, so the end hides it from the other specs. */
let ownTypeId = '';
const label = `regra ${Date.now().toString(36)}`;
const typeName = `Desenvolver ${label}`;

const screenshot = (name: string) =>
  fileURLToPath(new URL(`../test-results/rules-existing-${name}.png`, import.meta.url));

async function openRules(page: Page, boardId: string): Promise<Locator> {
  await page.goto(`/boards/${boardId}`);
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  return dialog.getByRole('tabpanel', { name: 'Tarefas seguintes' });
}

const save = (rule: Locator) => rule.getByRole('button', { name: 'Salvar', exact: true }).click();

/** The step names after the main task, in order. */
const stepNames = (page: Page) =>
  page.getByRole('region', { name: 'Tarefas encadeadas' }).locator('.chain__item .chain__type');

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

// Also after a failure.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await everyStep([
    async () => {
      const hidden = await page.request.patch(`/api/v1/task-types/${ownTypeId}`, {
        data: { isHidden: true },
      });
      expect(hidden.ok(), await hidden.text()).toBe(true);
    },
    () => setTheme(page, 'dark'),
    () => page.close(),
  ]);
});

test('a rule created, changed and deleted reaches the board’s existing tasks', async ({ page }) => {
  ownTypeId = (await postJson<{ id: string }>(page, '/api/v1/task-types', { name: typeName })).id;
  const testing = await typeId(page, 'Testar funcionalidade');
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name: `Quadro ${label}` });
  const done = { name: 'Entregue', timeBehaviour: 'done' };
  await postJson(page, `/api/v1/boards/${board.id}/stages`, done);
  const newTask = (title: string) =>
    postTask<Task>(page, { boardId: board.id, title, typeId: ownTypeId });
  const follower = await newTask('Segue o quadro');
  const own = await newTask('Etapas próprias');

  // Created: both tasks, older than the rule, get its step.
  let rules = await openRules(page, board.id);
  const draft = rules.getByRole('form', { name: 'Nova regra de tarefas seguintes' });
  await pickIn(draft, 'Tipo da tarefa', typeName);
  await pickIn(draft, 'Tipo da tarefa seguinte 1', 'Revisar o código');
  await save(draft);
  const rule = rules.getByRole('form', { name: `Regra de ${typeName}` });
  await expect(rule.getByRole('status')).toHaveText('Regra salva: 2 tarefas mudam com ela');
  await page.goto(`/tasks/${follower.number}`);
  await expect(stepNames(page)).toHaveText(['Revisar o código']);

  // One task gets steps of its own.
  const edited = await page.request.put(`/api/v1/tasks/${own.number}/chain-steps`, {
    data: { steps: [{ typeId: testing, isOngoing: false }] },
  });
  expect(edited.ok(), await edited.text()).toBe(true);

  // Changed: only the task that follows the rule gets the new step.
  rules = await openRules(page, board.id);
  await rule.getByRole('button', { name: 'Adicionar tarefa seguinte' }).click();
  await pickIn(rule, 'Tipo da tarefa seguinte 2', 'Testar funcionalidade');
  await save(rule);
  await expect(rule.getByRole('status')).toHaveText('Regra salva: 1 tarefa muda com ela');
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    expect(await lowContrast(page), `Automações after a save (${theme})`).toEqual([]);
    await page.screenshot({ path: screenshot(`saved-${theme}`) });
  }
  await page.goto(`/tasks/${follower.number}`);
  await expect(stepNames(page)).toHaveText(['Revisar o código', 'Testar funcionalidade']);
  await page.goto(`/tasks/${own.number}`);
  await expect(stepNames(page)).toHaveText(['Testar funcionalidade']);

  // The Registro says who saved the rule and what the steps are now.
  await page.goto(`/tasks/${follower.number}`);
  await page.getByRole('tab', { name: 'Registro' }).click();
  const log = page.getByRole('tabpanel', { name: 'Registro' });
  await log.getByRole('button', { name: 'Lista' }).click();
  await expect(log).toContainText(
    `${seed.userA.name} salvou a regra de tarefas seguintes do quadro, e as desta tarefa passaram a ser: Revisar o código, Testar funcionalidade`,
  );
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(stepNames(page)).toHaveCount(2);
    await page.getByRole('tab', { name: 'Registro' }).click();
    await log.getByRole('button', { name: 'Lista' }).click();
    await expect(log).toContainText('salvou a regra');
    await page.screenshot({ path: screenshot(`task-${theme}`), fullPage: true });
  }

  // Deleted: its steps go away, the task's own stay.
  rules = await openRules(page, board.id);
  await rule.getByRole('button', { name: 'Apagar', exact: true }).click();
  await expect(draft.getByRole('status')).toHaveText(
    'Regra apagada: 1 tarefa fica sem as etapas dela',
  );
  const chainOf = async (task: Task) =>
    (await getJson<Task>(page, `/api/v1/tasks/${task.number}`)).chain.followups.map(
      (step) => step.typeName,
    );
  await expect.poll(() => chainOf(follower)).toEqual([]);
  expect(await chainOf(own)).toEqual(['Testar funcionalidade']);
});
