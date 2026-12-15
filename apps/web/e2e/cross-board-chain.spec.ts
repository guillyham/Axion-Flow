// "Especificação → Sprint" end to end (docs/design/automations/cross-board-chain.md, approved by
// the owner 2026-12-03): a board admin builds the rule in Configurações do quadro › Automações ›
// Criar em outro quadro; the planning types the hours into the spec's Planejamento; delivering the
// spec makes the worker create the task on the current sprint with its hours; delivering that task
// offers the next one with its own planned hours. A task may also choose another board for itself
// in Planejamento, and another project and title for the task the rule creates. Then the two ways it can fall short: a missing estimate (created anyway, marked
// and announced) and no current sprint (nothing created, announced). Each step may also name who
// will do it, and its task is created with that person assigned. Everything runs on the isolated
// e2e server and its throwaway database.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { pickerField, pickIn } from './support/pickers.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, people, postJson, postTask, seed, typeId } from './support/session.js';

type Board = { id: string; name: string; stages: { id: string; name: string }[] };
type Task = {
  id: string;
  number: number;
  title: string;
  boardId: string;
  projectId: string | null;
  chain: { followups: { id: string }[] };
  estimateMinutes: number | null;
  assignees: { id: string }[];
  createdFrom: { number: number } | null;
};
type LogEntry = { type: string; data: Record<string, unknown> };
type Notification = { kind: string; task: { number: number } };

/** A calendar day `days` from today, as the API takes sprint dates. */
function dayFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

const stageId = (board: Board, name: string) => board.stages.find((s) => s.name === name)!.id;

/** A board with the given columns, each `[name, timeBehaviour]`. */
async function boardWith(
  page: Page,
  body: Record<string, unknown>,
  stages: [string, 'counting' | 'done'][],
): Promise<Board> {
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', body);
  for (const [name, timeBehaviour] of stages) {
    await postJson(page, `/api/v1/boards/${created.id}/stages`, { name, timeBehaviour });
  }
  return getJson<Board>(page, `/api/v1/boards/${created.id}`);
}

type World = { spec: Board; sprint: Board; stem: string; specType: string; web: string };

/**
 * An Especificação board and a current sprint whose chain gives Implementação Web its Revisar o
 * código and Testar funcionalidade. Names carry `label`, so each test has its own family of sprints.
 */
async function worldFor(page: Page, label: string): Promise<World> {
  const stem = `Sprint ${label}`;
  const specType = (
    await postJson<{ id: string }>(page, '/api/v1/task-types', {
      name: `Especificação ${label}`,
    })
  ).id;
  const spec = await boardWith(page, { name: `Especificação ${label}` }, [
    ['Em planejamento', 'counting'],
    ['Entregue', 'done'],
  ]);
  const sprint = await boardWith(
    page,
    {
      name: `${stem} 161`,
      isSprint: true,
      sprintStartsOn: dayFromToday(-3),
      sprintEndsOn: dayFromToday(8),
    },
    [
      ['Fazendo', 'counting'],
      ['Feito', 'done'],
    ],
  );
  const [web, review, testing] = await Promise.all([
    typeId(page, 'Implementação Web'),
    typeId(page, 'Revisar o código'),
    typeId(page, 'Testar funcionalidade'),
  ]);
  const put = await page.request.put(`/api/v1/boards/${sprint.id}/chain-rules`, {
    data: {
      rules: [
        {
          triggerTypeId: web,
          followups: [
            { typeId: review, maxDurationMinutes: null },
            { typeId: testing, maxDurationMinutes: null },
          ],
        },
      ],
    },
  });
  expect(put.ok()).toBe(true);
  return { spec, sprint, stem, specType, web };
}

/** The rule, saved through the API, for the tests that are not about the builder. */
async function saveRule(page: Page, world: World): Promise<void> {
  await postJson(page, `/api/v1/boards/${world.spec.id}/automations`, {
    name: 'Especificação pronta → Sprint',
    isEnabled: true,
    triggerStageId: stageId(world.spec, 'Entregue'),
    taskTypeId: world.specType,
    targetMode: 'current_sprint',
    targetNameStem: world.stem,
    targetBoardId: null,
    createdTypeId: world.web,
    missingEstimatePolicy: 'create_and_warn',
  });
}

async function specTask(page: Page, world: World, title: string): Promise<Task> {
  return postTask<Task>(page, {
    boardId: world.spec.id,
    title,
    typeId: world.specType,
  });
}

type RuleOffer = { taskNumber: number; automationId: string };
type Moved = { nextFollowup: { id: string } | null; ruleOffers: RuleOffer[] };

/**
 * Moves the task through the API as the person signed in, who then says Criar to every board rule
 * that asks (owner, 2026-12-10: a person's own move asks first; the prompt has its own test).
 */
async function move(page: Page, number: number, stage: string): Promise<Moved> {
  const moved = await postJson<Moved>(page, `/api/v1/tasks/${number}/move`, { stageId: stage });
  for (const offer of moved.ruleOffers) await sayCriar(page, offer);
  return moved;
}

const sayCriar = (page: Page, offer: RuleOffer) =>
  postJson(page, `/api/v1/tasks/${offer.taskNumber}/rule-tasks/${offer.automationId}`, {});

/** What the rule did, from the source's Registro, once the worker has run it. */
async function ranFrom(page: Page, number: number): Promise<LogEntry> {
  let ran: LogEntry | undefined;
  await expect
    .poll(async () => {
      const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${number}/log`);
      ran = log.items.find((entry) => entry.type === 'board_automation.ran');
      return ran !== undefined;
    })
    .toBe(true);
  return ran!;
}

async function notificationKinds(page: Page, number: number): Promise<string[]> {
  const { items } = await getJson<{ items: Notification[] }>(page, '/api/v1/notifications');
  return items.filter((item) => item.task.number === number).map((item) => item.kind);
}

/**
 * Types one row's hours into the task's Planejamento, key by key, and presses Enter, which saves
 * them; the box then shows them as HH:MM (`saved`).
 */
async function planHours(page: Page, type: string, typed: string, saved: string) {
  const box = page.getByRole('textbox', { name: `Horas de ${type}` });
  await box.click();
  await box.pressSequentially(typed);
  await box.press('Enter');
  await expect(box).toHaveValue(saved);
}

async function openCrossBoardTab(page: Page, board: Board): Promise<Locator> {
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await dialog.getByRole('tab', { name: 'Criar em outro quadro' }).click();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

test('planning hours on the spec become the sprint task’s estimate, and its follow-up’s', async ({
  page,
}) => {
  const world = await worldFor(page, 'fluxo');

  // The admin builds the rule in the board's Configurações.
  const dialog = await openCrossBoardTab(page, world.spec);
  await dialog.getByRole('button', { name: 'Nova regra' }).click();
  const form = dialog.getByRole('form', { name: 'Regra de criar em outro quadro' });
  await form.getByLabel('Nome da regra').fill('Especificação pronta → Sprint');
  await pickIn(form, 'Coluna', 'Entregue');
  await form.getByRole('button', { name: 'Só tarefas de um tipo' }).click();
  await page.getByRole('combobox', { name: /^Digite para procurar/ }).fill('Especificação fluxo');
  await page
    .getByRole('listbox', { name: 'Só tarefas de um tipo' })
    .getByRole('option', { name: 'Especificação fluxo' })
    .click();
  // The family of sprints by its whole name, from a searchable list; where it goes today shows
  // before the created type is chosen (owner report 2026-12-03).
  await pickIn(form, 'Nome dos quadros', world.stem);
  await expect(pickerField(form, 'Nome dos quadros')).toHaveText(world.stem);
  await expect(form).toContainText(`${world.stem} 161 · `);
  await expect(form).not.toContainText('nenhum quadro com esse nome');
  await pickIn(form, 'Tipo da tarefa criada', 'Implementação Web');
  await expect(form.getByRole('row')).toHaveText([
    /Tarefa criada na sprint/,
    /Implementação Web criada agora/,
    /Revisar o código seguinte/,
    /Testar funcionalidade seguinte/,
  ]);
  await form.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(
    dialog.getByRole('article', { name: 'Especificação pronta → Sprint' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  // The planning types the hours into the spec's Planejamento.
  const spec = await specTask(page, world, 'Cadastro de lembretes por agendamento');
  await page.goto(`/tasks/${spec.number}`);
  await expect(pickerField(page.locator('body'), 'Vai para')).toHaveText(
    `Sprint atual (${world.stem} 161)`,
  );
  // The app's hours box, HH:MM: "0200" is 02:00, "1:00" is 01:00, "0030" is 00:30.
  await planHours(page, 'Implementação Web', '0200', '02:00');
  await planHours(page, 'Revisar o código', '1:00', '01:00');
  await planHours(page, 'Testar funcionalidade', '0030', '00:30');
  await expect(page.locator('.chain__foot strong')).toHaveText('03:30');

  // Delivering the spec creates the task on the sprint, with its hours and nobody assigned.
  await move(page, spec.number, stageId(world.spec, 'Entregue'));
  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created', targetBoardName: `${world.stem} 161` });
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created).toMatchObject({
    title: spec.title,
    boardId: world.sprint.id,
    estimateMinutes: 120,
    assignees: [],
    createdFrom: { number: spec.number },
  });
  await page.goto(`/tasks/${created.number}`);
  // Planejamento's "planned from" line now sits in the chain's main row (owner, 2026-12-03).
  await expect(page.getByRole('region', { name: 'Tarefas encadeadas' })).toContainText(
    `Principal · do Planejamento de #${spec.number}`,
  );

  // Delivering the sprint task offers the next one, which carries its planned hour.
  const delivered = await move(page, created.number, stageId(world.sprint, 'Feito'));
  const followup = await postJson<Task>(
    page,
    `/api/v1/followups/${delivered.nextFollowup!.id}/create`,
    {},
  );
  const review = await getJson<Task>(page, `/api/v1/tasks/${followup.number}`);
  expect(review).toMatchObject({ boardId: world.sprint.id, estimateMinutes: 60 });

  await screenshotBothThemes(page, world, spec.number);
});

/**
 * The builder with a simulation and the spec's Planejamento, in dark and light, for the side-by-side
 * check against docs/design/automations/renders (d-quadro-outros, e-fluxo-planejamento).
 */
async function screenshotBothThemes(page: Page, world: World, specNumber: number) {
  const screenshot = (name: string) =>
    fileURLToPath(new URL(`./screenshots/cross-board-${name}.png`, import.meta.url));
  // Tall enough for the whole builder, as the mock render shows it.
  await page.setViewportSize({ width: 1440, height: 1900 });
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const dialog = await openCrossBoardTab(page, world.spec);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await dialog.getByLabel('Testar com a tarefa').fill(String(specNumber));
    await dialog.getByRole('button', { name: 'Simular' }).click();
    await expect(dialog.getByLabel('Resultado da simulação')).toBeVisible();
    await dialog.screenshot({ path: screenshot(`rule-${theme}`) });
    await page.goto(`/tasks/${specNumber}`);
    await expect(page.locator('.chain__foot strong')).toHaveText('03:30');
    await page.screenshot({ path: screenshot(`planning-${theme}`) });
  }
  await setTheme(page, 'dark');
}

test('a missing estimate still creates the task, marked, and tells who delivered', async ({
  page,
}) => {
  const world = await worldFor(page, 'faltando');
  await saveRule(page, world);
  const spec = await specTask(page, world, 'Sem horas para a implementação');
  await page.goto(`/tasks/${spec.number}`);
  await planHours(page, 'Revisar o código', '1', '01:00');
  await expect(page.getByText('Falta a estimativa de Implementação Web')).toBeVisible();

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created', skipReason: 'missing_estimate' });
  const createdNumber = ran.data.createdTaskNumber as number;
  const created = await getJson<Task>(page, `/api/v1/tasks/${createdNumber}`);
  expect(created.estimateMinutes).toBeNull();
  await page.goto(`/tasks/${createdNumber}`);
  await expect(page.locator('.time-worked__estimate[data-tone="missing"]')).toHaveText('Estimar');
  await expect(page.getByRole('button', { name: 'Alterar a estimativa' })).toHaveAttribute(
    'title',
    'Alterar a estimativa · sem estimativa do planejamento',
  );
  await expect
    .poll(() => notificationKinds(page, createdNumber))
    .toContain('board_automation_missing_estimate');
});

test('a task may send its new task to another board than the rule’s', async ({ page }) => {
  const world = await worldFor(page, 'escolha');
  await saveRule(page, world);
  const support = await boardWith(page, { name: 'Sustentação escolha' }, [['Fazendo', 'counting']]);
  const spec = await specTask(page, world, 'Vai para a sustentação');

  await page.goto(`/tasks/${spec.number}`);
  await pickIn(page.locator('body'), 'Vai para', support.name);
  await expect(page.getByText('Escolhido só para esta tarefa')).toBeVisible();
  // The rows follow the chosen board: it has no Tarefas seguintes for Implementação Web.
  await expect(page.getByRole('textbox', { name: /^Horas de / })).toHaveCount(1);
  await planHours(page, 'Implementação Web', '2', '02:00');

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created', targetBoardName: support.name });
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created).toMatchObject({ boardId: support.id, estimateMinutes: 120 });

  // From then on the spec's Vai para and its hours are a record, no longer a choice.
  await page.reload();
  await expect(page.getByText(`Foi para ${support.name}: #${created.number}`)).toBeVisible();
  await expect(pickerField(page.locator('body'), 'Vai para')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /^Horas de / })).toHaveCount(0);
  await expect(page.locator('.planning__hours-text')).toHaveText(['02:00']);
});

test('a task may put the task the rule creates in another project; its next steps follow', async ({
  page,
}) => {
  const world = await worldFor(page, 'projeto');
  await saveRule(page, world);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Cliente projeto',
  });
  const web = await postJson<{ id: string; name: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: 'web build projeto',
  });
  const spec = await specTask(page, world, 'Dev em outro projeto');

  await page.goto(`/tasks/${spec.number}`);
  const project = pickerField(page.locator('body'), 'Projeto');
  await expect(project).toHaveText(`Projeto desta tarefa (${seed.project.name})`);
  await pickIn(page.locator('body'), 'Projeto', web.name);
  await expect(project).toHaveText(web.name);
  await expect(page.getByText('as Tarefas seguintes da tarefa criada vão junto')).toBeVisible();

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created' });
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created.projectId).toBe(web.id);
  const review = await postJson<Task>(
    page,
    `/api/v1/followups/${created.chain.followups[0]!.id}/create`,
    {},
  );
  expect(review.projectId).toBe(web.id);

  // From then on the spec's Projeto is a record, no longer a choice.
  await page.reload();
  await expect(page.getByText(`Foi para o projeto ${web.name}`)).toBeVisible();
  await expect(pickerField(page.locator('body'), 'Projeto')).toHaveCount(0);
  const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${spec.number}/log`);
  expect(log.items.find((entry) => entry.type === 'task.planned_project_set')?.data).toMatchObject({
    afterProjectName: web.name,
  });
});

// Owner request 2026-12-08: the sprint task drops the specification's "[ESPECIFICAR]" prefix.
test('a task may give the task the rule creates another title', async ({ page }) => {
  const world = await worldFor(page, 'titulo');
  await saveRule(page, world);
  const source = '[ESPECIFICAR] Tratar RG no campo "InscricaoEstadualTomador" NFSe';
  const sprintTitle = 'Tratar RG no campo "InscricaoEstadualTomador" NFSe';
  const spec = await specTask(page, world, source);

  await page.goto(`/tasks/${spec.number}`);
  const title = page.getByRole('textbox', { name: 'Título', exact: true });
  await expect(title).toHaveValue(source);
  await title.fill(sprintTitle);
  await title.press('Enter');
  await expect(page.getByText('Só para a tarefa criada')).toBeVisible();
  await page.reload();
  await expect(title).toHaveValue(sprintTitle);
  await screenshotTitleBothThemes(page, 'edit');

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created' });
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created.title).toBe(sprintTitle);

  // From then on the spec's Título is a record, no longer a field.
  await page.reload();
  await expect(page.getByText(`Criada como “${sprintTitle}”`)).toBeVisible();
  await expect(title).toHaveCount(0);
  await screenshotTitleBothThemes(page, 'record');
  const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${spec.number}/log`);
  expect(log.items.find((entry) => entry.type === 'task.planned_title_set')?.data).toMatchObject({
    before: null,
    after: sprintTitle,
  });
});

/** Tarefas encadeadas with its Título, in light and dark, for the look check of the section. */
async function screenshotTitleBothThemes(page: Page, name: string) {
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.locator('.chain').screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/cross-board-title-${name}-${theme}.png`, import.meta.url),
      ),
    });
  }
  await setTheme(page, 'dark');
}

test('with no current sprint nothing is created, and who delivered is told', async ({ page }) => {
  const world = await worldFor(page, 'semsprint');
  await saveRule(page, world);
  // The family's only board is renamed: today there is no board of that name.
  const rename = await page.request.patch(`/api/v1/boards/${world.sprint.id}`, {
    data: { name: 'Outro nome semsprint' },
  });
  expect(rename.ok()).toBe(true);
  const spec = await specTask(page, world, 'Sem sprint para ir');

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({
    outcome: 'skipped',
    skipReason: 'no_target_board',
    createdTaskNumber: null,
  });
  await expect
    .poll(() => notificationKinds(page, spec.number))
    .toContain('board_automation_not_created');
  await page.goto(`/tasks/${spec.number}`);
  await page.getByRole('tab', { name: 'Registro' }).click();
  await expect(
    page.getByText('Automação “Especificação pronta → Sprint” não criou a tarefa'),
  ).toBeVisible();
});

// Regression (owner report 2026-12-03): the ~100 created types opened upwards over the dialog's
// header, with no search. They open downwards inside the dialog's body when there is room there.
test('the created type opens downwards inside the dialog, searchable', async ({ page }) => {
  const world = await worldFor(page, 'lista');
  await saveRule(page, world);
  const dialog = await openCrossBoardTab(page, world.spec);
  const form = dialog.getByRole('form', { name: 'Regra de criar em outro quadro' });
  const field = pickerField(form, 'Tipo da tarefa criada');
  // The field near the top of the dialog's body, with the body's room below it.
  await field.evaluate((element) => element.scrollIntoView({ block: 'start' }));

  await field.click();
  const list = form.locator('.search-picker__popover');
  await expect(list).toBeVisible();
  const header = (await dialog.locator('.automations__header').boundingBox())!;
  const fieldBox = (await field.boundingBox())!;
  const listBox = (await list.boundingBox())!;
  expect(listBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
  expect(listBox.y).toBeGreaterThanOrEqual(header.y + header.height);
  const dialogBox = (await dialog.boundingBox())!;
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);

  await page.getByRole('combobox', { name: /^Digite para procurar/ }).fill('Revisar o c');
  await expect(form.getByRole('listbox', { name: 'Tipo da tarefa criada' })).toContainText(
    'Revisar o código',
  );

  // The open list in both themes, for the side-by-side check (light: edge and shadow).
  for (const theme of ['light', 'dark'] as const) {
    await page.keyboard.press('Escape');
    await setTheme(page, theme);
    const themed = await openCrossBoardTab(page, world.spec);
    const themedField = pickerField(themed, 'Tipo da tarefa criada');
    await themedField.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await themedField.click();
    await expect(themed.locator('.search-picker__popover')).toBeVisible();
    await themed.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/cross-board-type-picker-${theme}.png`, import.meta.url),
      ),
    });
  }
});

// Regression (owner report 2026-12-03): the spec's own Tarefas encadeadas offered Criar on the
// steps the board rule creates on the sprint. Those say where they will be created instead; a step
// the rule does not create keeps its Criar.
test('the spec’s chain has no Criar for the steps the rule creates', async ({ page }) => {
  const world = await worldFor(page, 'cadeia');
  await saveRule(page, world);
  const [review, other] = await Promise.all([
    typeId(page, 'Revisar o código'),
    postJson<{ id: string }>(page, '/api/v1/task-types', { name: 'Homologar cadeia' }),
  ]);
  const put = await page.request.put(`/api/v1/boards/${world.spec.id}/chain-rules`, {
    data: {
      rules: [
        {
          triggerTypeId: world.specType,
          followups: [
            { typeId: world.web, maxDurationMinutes: null },
            { typeId: review, maxDurationMinutes: null },
            { typeId: other.id, maxDurationMinutes: null },
          ],
        },
      ],
    },
  });
  expect(put.ok()).toBe(true);
  const spec = await postTask<Task>(page, {
    boardId: world.spec.id,
    title: 'Especificação com cadeia própria',
    typeId: world.specType,
    applyChainRule: true,
  });

  await page.goto(`/tasks/${spec.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(chain).toContainText(`nasce na ${world.stem} 161`);
  await expect(chain).toContainText(`seguinte em ${world.stem} 161`);
  await expect(chain.getByRole('button', { name: /^Criar a tarefa seguinte / })).toHaveCount(1);
  await expect(
    chain.getByRole('button', { name: 'Criar a tarefa seguinte Homologar cadeia' }),
  ).toBeVisible();
});

/** Picks who will do a step in Tarefas encadeadas, from its avatar button's list. */
async function planPerson(chain: Locator, type: string, name: string) {
  await chain.getByRole('button', { name: `Quem faz ${type}: ninguém ainda` }).click();
  // Picking saves at once and closes the list, so the radio is clicked, not checked.
  await chain.getByRole('radio', { name: new RegExp(name) }).click();
  await expect(chain.getByRole('button', { name: `Quem faz ${type}: ${name}` })).toBeVisible();
}

// Owner's combined design (2026-12-03): Planejamento lives in Tarefas encadeadas, with a planned
// person per step; the tasks the rule creates come with that person assigned.
test('the person planned for each step is assigned when the rule creates its task', async ({
  page,
}) => {
  const world = await worldFor(page, 'pessoa');
  await saveRule(page, world);
  const { ana } = await people(page);
  const spec = await specTask(page, world, 'Quem faz cada etapa');

  await page.goto(`/tasks/${spec.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(chain).toContainText(`nasce na ${world.stem} 161 · ninguém ainda`);
  await planPerson(chain, 'Implementação Web', ana.name);
  await planPerson(chain, 'Revisar o código', ana.name);
  await planHours(page, 'Implementação Web', '0200', '02:00');
  await expect(chain).toContainText(`nasce na ${world.stem} 161 · ${ana.name}`);
  await expect(chain).toContainText(`seguinte em ${world.stem} 161 · ${ana.name}`);
  await expect(chain).toContainText('Testar funcionalidade');
  await expect(chain.locator('.chain__foot')).toContainText('Total 02:00');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${spec.number}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain
      .getByRole('button', { name: `Quem faz Testar funcionalidade: ninguém ainda` })
      .click();
    // The list is fixed to the screen beside its button (useFixedMenu), outside the chain's box.
    const list = page.locator('.chain__people');
    await expect(list).toContainText('Disponível');
    const chainBox = (await chain.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    const left = Math.min(chainBox.x, listBox.x);
    const top = Math.min(chainBox.y, listBox.y);
    await page.screenshot({
      clip: {
        x: left,
        y: top,
        width: Math.max(chainBox.x + chainBox.width, listBox.x + listBox.width) - left,
        height: Math.max(chainBox.y + chainBox.height, listBox.y + listBox.height) - top,
      },
      path: fileURLToPath(
        new URL(`./screenshots/cross-board-planned-people-${theme}.png`, import.meta.url),
      ),
    });
    await page.keyboard.press('Escape');
  }
  await setTheme(page, 'dark');

  // In the sprint's Capacidade the planned steps are Ana's, as previstas (owner, 2026-12-03).
  const participants = await page.request.put(
    `/api/v1/boards/${world.sprint.id}/sprint-participants`,
    { data: { userIds: [ana.id] } },
  );
  expect(participants.ok()).toBe(true);
  /** Ana's row in the sprint's Capacidade, opened; the page is loaded again for the theme. */
  const anasCapacity = async () => {
    await page.goto(`/boards/${world.sprint.id}`);
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
    const row = dialog.locator('.capacity-person').filter({ hasText: ana.name });
    await row.locator('summary').click();
    return row;
  };
  const planned = (await anasCapacity()).locator('.task-share[data-planned]');
  await expect(planned.locator('.task-share__title')).toHaveText([
    `Implementação Web da #${spec.number}`,
  ]);
  await expect(planned.locator('.task-share__progress')).toHaveText(
    'prevista · ainda não criada, 2h planejadas',
  );
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const row = await anasCapacity();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(row.locator('.task-share[data-planned]')).toBeVisible();
    await row.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/cross-board-capacity-prevista-${theme}.png`, import.meta.url),
      ),
    });
  }
  await setTheme(page, 'dark');
  await page.goto(`/tasks/${spec.number}`);

  await move(page, spec.number, stageId(world.spec, 'Entregue'));

  const ran = await ranFrom(page, spec.number);
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created.assignees.map((person) => person.id)).toEqual([ana.id]);
  // In Capacidade the created task took the prevista's place: counted once, as the real task.
  const capacity = await getJson<{
    participants: { userId: string; tasks: { number: number; isPlanned: boolean }[] }[];
  }>(page, `/api/v1/boards/${world.sprint.id}/capacity`);
  const anasRows = capacity.participants.find((person) => person.userId === ana.id)!.tasks;
  expect(anasRows.filter((task) => task.isPlanned).map((task) => task.number)).not.toContain(
    spec.number,
  );
  expect(anasRows.map((task) => task.number)).toContain(created.number);
  // The spec's chain is now a record: the created task as a link, the rest as text.
  await page.reload();
  await expect(
    chain.getByRole('link', { name: `#${created.number} ${created.title}` }),
  ).toBeVisible();
  await expect(chain.getByRole('button', { name: /^Quem faz / })).toHaveCount(0);

  // The sprint task's follow-up, planned for Ana too, is created with her assigned.
  const delivered = await move(page, created.number, stageId(world.sprint, 'Feito'));
  const followup = await postJson<Task>(
    page,
    `/api/v1/followups/${delivered.nextFollowup!.id}/create`,
    {},
  );
  const review = await getJson<Task>(page, `/api/v1/tasks/${followup.number}`);
  expect(review.assignees.map((person) => person.id)).toEqual([ana.id]);
});

// Owner, 2026-12-03: a plain chain step (Tarefas seguintes) gets the same person picker beside its
// Criar, and Criar makes the task with that person assigned.
test('a plain chain step’s person is assigned when Criar makes its task', async ({ page }) => {
  const label = 'simples';
  const { ana } = await people(page);
  const ownType = (
    await postJson<{ id: string }>(page, '/api/v1/task-types', { name: `Análise ${label}` })
  ).id;
  const review = await typeId(page, 'Revisar o código');
  const board = await boardWith(page, { name: `Quadro ${label}` }, [
    ['Fazendo', 'counting'],
    ['Feito', 'done'],
  ]);
  const put = await page.request.put(`/api/v1/boards/${board.id}/chain-rules`, {
    data: {
      rules: [
        { triggerTypeId: ownType, followups: [{ typeId: review, maxDurationMinutes: null }] },
      ],
    },
  });
  expect(put.ok()).toBe(true);
  const main = await postTask<Task>(page, {
    boardId: board.id,
    title: 'Com uma seguinte',
    typeId: ownType,
    applyChainRule: true,
  });

  await page.goto(`/tasks/${main.number}`);
  const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(chain).toContainText('ninguém ainda');
  await planPerson(chain, 'Revisar o código', ana.name);
  await expect(chain).toContainText(`sem duração máxima · ${ana.name}`);
  await chain.getByRole('button', { name: 'Criar a tarefa seguinte Revisar o código' }).click();

  // The created step shows its task and real assignees, with no picker.
  await expect(chain.getByRole('link', { name: /\[REVIS/ })).toBeVisible();
  await expect(chain.getByRole('button', { name: /^Quem faz / })).toHaveCount(0);
  const { chain: saved } = await getJson<{
    chain: { followups: { task: { number: number } | null }[] };
  }>(page, `/api/v1/tasks/${main.number}`);
  const createdNumber = saved.followups[0]!.task!.number;
  const created = await getJson<Task>(page, `/api/v1/tasks/${createdNumber}`);
  expect(created.assignees.map((person) => person.id)).toEqual([ana.id]);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${main.number}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/cross-board-plain-step-${theme}.png`, import.meta.url),
      ),
    });
  }
  await setTheme(page, 'dark');
});

// Bug 2026-12-10 (owner: "task on a cross board, aren't calling the confirm opening the other
// tasks prompt"): Entregar on a task the rule created asks before creating its chain's next step.
test('delivering the task the rule created asks to create its next step', async ({ page }) => {
  const world = await worldFor(page, 'entrega');
  await saveRule(page, world);
  const spec = await specTask(page, world, 'Tela de login com lembrete');
  await move(page, spec.number, stageId(world.spec, 'Entregue'));
  const ran = await ranFrom(page, spec.number);
  const createdNumber = ran.data.createdTaskNumber as number;

  await page.goto(`/tasks/${createdNumber}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen.getByRole('region', { name: 'Tarefas encadeadas' })).toContainText(
    'Oferecida quando esta for entregue',
  );
  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();

  const prompt = page.getByRole('alertdialog', { name: /^Criar a próxima tarefa: / });
  // Not the tag before it: chain-rules.spec.ts gives the same type a short name.
  await expect(prompt).toContainText(`] ${createdNumber} - Tela de login com lembrete`);
});

// Owner, 2026-12-10: "the prompt has to show up to the user that moves the task to the stage that
// procs the events" (ask before creating). Delivering the spec on its task screen asks; Criar
// makes the sprint task and its chain. Agora não leaves a Criar in the spec's Tarefas encadeadas.
test('delivering the spec asks its mover before the rule creates; Criar makes the sprint task', async ({
  page,
}) => {
  const world = await worldFor(page, 'pergunta');
  await saveRule(page, world);
  const spec = await specTask(page, world, 'Cadastro com pergunta');
  await page.goto(`/tasks/${spec.number}`);
  const screen = page.getByRole('main').locator('.task-screen');

  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  const prompt = page.getByRole('alertdialog', {
    name: `Criar as tarefas em ${world.stem} 161?`,
  });
  await expect(prompt).toContainText('Implementação Web');
  await expect(prompt).toContainText('depois Revisar o código, Testar funcionalidade');
  await promptScreenshots(page, prompt);
  await prompt.getByRole('button', { name: 'Criar', exact: true }).click();
  await expect(prompt).toHaveCount(0);

  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created' });
  const created = await getJson<Task>(page, `/api/v1/tasks/${ran.data.createdTaskNumber}`);
  expect(created).toMatchObject({ boardId: world.sprint.id, createdFrom: { number: spec.number } });
  expect(created.chain.followups).toHaveLength(2);
});

test('Agora não leaves the rule waiting, with Criar in the spec’s Tarefas encadeadas', async ({
  page,
}) => {
  const world = await worldFor(page, 'depois');
  await saveRule(page, world);
  const spec = await specTask(page, world, 'Cadastro para depois');
  await page.goto(`/tasks/${spec.number}`);
  const screen = page.getByRole('main').locator('.task-screen');

  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  const prompt = page.getByRole('alertdialog', { name: /^Criar as tarefas em/ });
  await prompt.getByRole('button', { name: 'Agora não' }).click();
  await expect(prompt).toHaveCount(0);
  const chain = screen.getByRole('region', { name: 'Tarefas encadeadas' });
  const waiting = chain.locator('.chain__waiting');
  await expect(waiting).toContainText(
    `A regra espera o Criar para fazer as tarefas em ${world.stem} 161.`,
  );
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain.screenshot({ path: screenshotPath(`cross-board-waiting-${theme}`) });
  }

  await chain.getByRole('button', { name: `Criar as tarefas em ${world.stem} 161` }).click();
  const ran = await ranFrom(page, spec.number);
  expect(ran.data).toMatchObject({ outcome: 'created' });
  await expect(waiting).toHaveCount(0);
});

const screenshotPath = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));

/** The question in both themes, for the side-by-side check (kept out of git). */
async function promptScreenshots(page: Page, prompt: Locator) {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    await prompt.screenshot({ path: screenshotPath(`cross-board-prompt-${theme}`) });
  }
}
