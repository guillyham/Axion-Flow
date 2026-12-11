// Board chain rules (plan delivery 1, Task W7; spec §22, changed 2026-11-28): a board admin sets,
// in Configurações do quadro › Automações (a modal over the current screen), that a new Implementação Web task gets Revisar o código
// then Testar funcionalidade; the new-task form's Fluxo column shows that chain as steps for the
// chosen type and uses it unless "Seguir a automação" is turned off (on by default since
// 2026-12-11); delivering offers "[REVISÃO] …"; delivering to an aborted stage offers nothing.
//
// The spec works on a board of its own, so the other specs' board keeps no rule and no extra
// stage. It leaves the person's last board set back to the seeded one, and the type it gives a
// short name as it was, since a chain's titles start with that name on every board.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { everyStep } from './support/cleanup.js';
import { lowContrast } from './support/contrast.js';
import { optionNamed, pickIn, pickerField } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/modals/${name}.png`, import.meta.url));

const boardName = 'Automações e2e';
type Board = { id: string; stages: { id: string; name: string }[] };
type Task = { number: number; title: string; chain: { followups: FollowupItem[] } };
type FollowupItem = { typeName: string; maxDurationMinutes: number | null };

let board: Board;
/** Revisar o código's short name before the spec. */
let reviewShortName: string | null;

async function setReviewShortName(page: Page, shortName: string | null): Promise<void> {
  const review = await typeId(page, 'Revisar o código');
  const patch = await page.request.patch(`/api/v1/task-types/${review}`, { data: { shortName } });
  expect(patch.ok(), await patch.text()).toBe(true);
}

async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

/** Configurações do quadro › Automações, from the gear at the right of the board's tab strip. */
async function openFromGear(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.request.patch('/api/v1/me/preferences', { data: { theme } });
}

/** The rule and short name of the first test, set through the API for the tests after it. */
async function setRuleThroughApi(page: Page): Promise<void> {
  const [web, review, testing] = await Promise.all([
    typeId(page, 'Implementação Web'),
    typeId(page, 'Revisar o código'),
    typeId(page, 'Testar funcionalidade'),
  ]);
  const rules = [
    {
      triggerTypeId: web,
      followups: [
        { typeId: review, maxDurationMinutes: 120 },
        { typeId: testing, maxDurationMinutes: null },
      ],
    },
  ];
  const put = await page.request.put(`/api/v1/boards/${board.id}/chain-rules`, {
    data: { rules },
  });
  expect(put.ok()).toBe(true);
  await setReviewShortName(page, 'Revisão');
}

/** The new-task form, from the Backlog column's menu. */
async function openNewTaskForm(page: Page): Promise<Locator> {
  await page
    .getByRole('region', { name: 'Backlog' })
    .getByRole('button', { name: 'Opções da coluna Backlog' })
    .click();
  await page.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  return form;
}

/** The task's Registro, as a list (it opens as Árvore). */
async function openRegistro(page: Page, number: number): Promise<Locator> {
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('tab', { name: 'Registro' }).click();
  const panel = screen.getByRole('tabpanel', { name: 'Registro' });
  await panel.getByRole('button', { name: 'Lista' }).click();
  return panel;
}

async function tasksOnBoard(page: Page): Promise<Task[]> {
  const path = `/api/v1/tasks?boardId=${board.id}&limit=100`;
  return (await getJson<{ items: Task[] }>(page, path)).items;
}

test.beforeAll(async ({ browser }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { items: types } = await getJson<{ items: { name: string; shortName: string | null }[] }>(
    page,
    '/api/v1/task-types',
  );
  reviewShortName = types.find((type) => type.name === 'Revisar o código')!.shortName;
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: boardName,
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  const stages: [string, string, boolean][] = [
    ['Trabalhando', 'counting', false],
    ['Entregue', 'done', false],
    ['Abortada', 'done', true],
  ];
  for (const [name, timeBehaviour, isAborted] of stages) {
    await postJson(page, `/api/v1/boards/${created.id}/stages`, {
      name,
      timeBehaviour,
      isAborted,
    });
  }
  board = await getJson<Board>(page, `/api/v1/boards/${created.id}`);
  await page.close();
});

// Also after a failure.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const preferences = { theme: 'dark', boardId: seed.boardId, taskTabs: [] };
  await everyStep([
    () => setReviewShortName(page, reviewShortName),
    async () => {
      const patch = await page.request.patch('/api/v1/me/preferences', { data: preferences });
      expect(patch.ok(), await patch.text()).toBe(true);
    },
    () => page.close(),
  ]);
});

test('a board admin sets a chain rule in Automações', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${board.id}`);

  const dialog = await openFromGear(page);
  // A modal over the board: the URL does not change.
  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  // Laid out like Eu › Automações (owner request 2026-12-03): the rules as cards on the left, the
  // editor of the open one on the right. With no rule yet, the editor starts a new one.
  const rules = dialog.getByRole('tabpanel', { name: 'Tarefas seguintes' });
  const list = rules.getByRole('region', { name: 'Tarefas seguintes por tipo' });
  await expect(list).toContainText('Nenhuma regra ainda');

  const rule = rules.getByRole('form', { name: 'Nova regra de tarefas seguintes' });
  await pickIn(rule, 'Tipo da tarefa', 'Implementação Web');
  // The step's type is a searchable list: typing narrows it (the company has many types).
  await rule.getByRole('combobox', { name: 'Tipo da tarefa seguinte 1' }).click();
  await rule.getByRole('combobox', { name: /^Digite para procurar/ }).fill('revisar');
  const stepTypes = rule.getByRole('listbox', { name: 'Tipo da tarefa seguinte 1' });
  await expect(optionNamed(stepTypes, 'Revisar o código')).toBeVisible();
  await expect(optionNamed(stepTypes, 'Testar funcionalidade')).toHaveCount(0);
  await optionNamed(stepTypes, 'Revisar o código').click();
  await rule.getByRole('textbox', { name: 'Duração máxima de Revisar o código' }).fill('2h');
  await rule.getByRole('button', { name: 'Adicionar tarefa seguinte' }).click();
  await pickIn(rule, 'Tipo da tarefa seguinte 2', 'Testar funcionalidade');
  await expect(rule.getByRole('status')).toHaveText('Alterações não salvas');
  await expect(rule.getByLabel('Em resumo')).toContainText(
    'ela recebe as tarefas seguintes Revisar o código (até 2h) e Testar funcionalidade',
  );
  await rule.getByRole('button', { name: 'Salvar', exact: true }).click();
  const saved = rules.getByRole('form', { name: 'Regra de Implementação Web' });
  await expect(saved.getByRole('status')).toHaveText('Regra salva');
  await expect(list.getByRole('article', { name: 'Implementação Web' })).toContainText(
    'Revisar o código (até 2h) → Testar funcionalidade',
  );

  const stored = await getJson<{ items: { followups: FollowupItem[] }[] }>(
    page,
    `/api/v1/boards/${board.id}/chain-rules`,
  );
  expect(stored.items[0]!.followups).toEqual([
    expect.objectContaining({ typeName: 'Revisar o código', maxDurationMinutes: 120 }),
    expect.objectContaining({ typeName: 'Testar funcionalidade', maxDurationMinutes: null }),
  ]);

  // Short names are the whole company's: they moved to Configurações › Tipos (config-panel spec).
  await expect(dialog.getByRole('region', { name: 'Siglas dos tipos' })).toHaveCount(0);
  // The rules' "?" points there (with the rest of the explanation: owner, 2026-12-03), and a
  // company admin can open it from there, over Automações.
  await expect(dialog).not.toContainText('A sigla de cada tipo fica em Configurações › Tipos');
  await list.getByRole('button', { name: 'Ajuda: Tarefas seguintes por tipo' }).click();
  const help = list.getByRole('note');
  await expect(help).toContainText('Ao entregar, quem entregou escolhe se cria a próxima.');
  await expect(help).toContainText('A sigla de cada tipo fica em Configurações › Tipos');
  await help.getByRole('button', { name: 'Abrir Configurações › Tipos' }).click();
  const settings = page.getByRole('dialog', { name: 'Configurações da empresa' });
  await expect(settings.getByRole('tab', { name: 'Tipos' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await settings.getByRole('button', { name: 'Fechar' }).click();
  await expect(settings).toHaveCount(0);
  await expect(dialog).toBeVisible();

  await expectAaContrast(page, 'Automações (dark)');
  await page.screenshot({ path: screenshot('automations-dark') });
  await setTheme(page, 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await openFromGear(page);
  await expect(list.getByRole('article')).toHaveCount(1);
  await expectAaContrast(page, 'Automações (light)');
  await page.screenshot({ path: screenshot('automations-light') });
  await setTheme(page, 'dark');
});

test('the new-task form’s Fluxo uses the rule’s chain unless “Seguir a automação” is off', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setRuleThroughApi(page);
  await page.goto(`/boards/${board.id}`);
  const form = await openNewTaskForm(page);
  // Before a type, the Fluxo column asks for one.
  await expect(form.getByRole('complementary', { name: 'Escolher o tipo' })).toBeVisible();
  const flow = form.getByRole('complementary', { name: 'Fluxo da tarefa' });
  await expect(flow).toHaveCount(0);

  const title = 'Tela de pedidos: filtro por situação';
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Implementação Web');
  await form.getByRole('textbox', { name: 'Estimativa', exact: true }).fill('10:00');
  // The type has a rule, and the task follows it unless the switch is turned off.
  const followRule = flow.getByRole('switch', { name: 'Seguir a automação' });
  await expect(followRule).toBeEnabled();
  await expect(followRule).toHaveAttribute('aria-checked', 'true');
  await followRule.click();
  await expect(followRule).toHaveAttribute('aria-checked', 'false');
  await expect(flow).toContainText('Desligado: os 2 passos seguintes não serão criados.');
  const steps = flow.getByRole('list', { name: 'Passos' }).getByRole('listitem');
  await expect(steps).toHaveCount(1);

  await followRule.click();
  await expect(followRule).toHaveAttribute('aria-checked', 'true');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(1)).toContainText('Revisar o código');
  await expect(steps.nth(2)).toContainText('Testar funcionalidade');
  // Each step's title and hours can be changed for this task; an empty title box keeps the
  // generated one, numbered once the task exists.
  const reviewTitle = steps.nth(1).getByRole('textbox', { name: 'Título do passo 2' });
  await expect(reviewTitle).toHaveValue('');
  await expect(reviewTitle).toHaveAttribute('placeholder', `[REVISÃO] nº - ${title}`);
  const reviewHours = flow.getByRole('textbox', { name: 'Horas de Revisar o código' });
  const testHours = flow.getByRole('textbox', { name: 'Horas de Testar funcionalidade' });
  await expect(reviewHours).toHaveValue('2:00');
  await expect(testHours).toHaveValue('');
  await reviewHours.fill('2:99');
  await expect(form.getByRole('button', { name: 'Criar tarefa', exact: true })).toBeDisabled();
  await reviewHours.fill('230');
  await expect(reviewHours).toHaveValue('2:30');
  await testHours.fill('2:00');
  await testHours.blur();
  await expect(testHours).toHaveValue('2:00');

  // Another type: the chain follows it (Revisar o código has no rule of its own), and the
  // switch cannot be used there; back on the trigger type it is still on.
  await pickIn(form, 'Tipo', 'Revisar o código');
  await expect(flow).toContainText('Este tipo não tem fluxo neste quadro.');
  await expect(followRule).toBeDisabled();
  await pickIn(form, 'Tipo', 'Implementação Web');
  await expect(followRule).toHaveAttribute('aria-checked', 'true');
  await expect(steps).toHaveCount(3);

  await reviewHours.fill('2:30');
  await testHours.fill('2:00');

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    await expectAaContrast(page, `new-task form (${theme})`);
    await page.screenshot({ path: screenshot(`new-task-${theme}`) });
  }
  await setTheme(page, 'dark');

  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  const created = (await tasksOnBoard(page)).find((task) => task.title === title)!;
  expect(created.chain.followups).toEqual([
    expect.objectContaining({ typeName: 'Revisar o código', maxDurationMinutes: 150 }),
    expect.objectContaining({ typeName: 'Testar funcionalidade', maxDurationMinutes: 120 }),
  ]);
  const capacity = await getJson<{ estimatedMinutes: number }>(
    page,
    `/api/v1/boards/${board.id}/capacity`,
  );
  expect(capacity.estimatedMinutes).toBe(870);
});

test('with “Seguir a automação” off the task is created without the rule’s chain', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setRuleThroughApi(page);
  await page.goto(`/boards/${board.id}`);
  const form = await openNewTaskForm(page);
  const title = 'Ajustar rodapé do contrato';
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Implementação Web');
  const followRule = form.getByRole('switch', { name: 'Seguir a automação' });
  await followRule.click();
  await expect(followRule).toHaveAttribute('aria-checked', 'false');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  const created = (await tasksOnBoard(page)).find((task) => task.title === title)!;
  expect(created.chain.followups).toEqual([]);
  // Registro says only that it was created, with no rule.
  const log = await openRegistro(page, created.number);
  const creation = log.locator('.task-log__what').last();
  await expect(creation).toContainText('criou a tarefa');
  await expect(creation).not.toContainText('com as tarefas seguintes da regra do quadro');
});

test('delivering offers [REVISÃO] …; delivering that follow-up to Abortada offers nothing', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setRuleThroughApi(page);
  // Created through the form, where "Seguir a automação" starts on, so the rule's chain is applied.
  await page.goto(`/boards/${board.id}`);
  const form = await openNewTaskForm(page);
  const title = 'Checkout com cupom';
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Implementação Web');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);
  const task = (await tasksOnBoard(page)).find((item) => item.title === title)!;
  expect(task.chain.followups).toHaveLength(2);
  // Registro says the rule gave the chain.
  const log = await openRegistro(page, task.number);
  await expect(log.locator('.task-log__what').last()).toContainText(
    'criou a tarefa com as tarefas seguintes da regra do quadro',
  );

  // Entregar from the task screen's top row: the prompt asks first.
  await page.goto(`/tasks/${task.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  const followupTitle = `[REVISÃO] ${task.number} - ${title}`;
  const prompt = page.getByRole('alertdialog', {
    name: `Criar a próxima tarefa: ${followupTitle}?`,
  });
  await prompt.getByRole('button', { name: 'Criar' }).click();
  await expect(prompt).toHaveCount(0);
  const followup = (await tasksOnBoard(page)).find((item) => item.title === followupTitle)!;
  expect(followup).toBeTruthy();

  // The follow-up goes to Abortada: closed, but its dropped work offers no next follow-up.
  await page.goto(`/tasks/${followup.number}`);
  await screen.getByRole('button', { name: /^Etapa atual: Backlog\./ }).click();
  await screen.getByRole('menuitemradio', { name: /Abortada/ }).click();
  await expect(screen.getByRole('button', { name: /^Etapa atual: Abortada\./ })).toBeVisible();
  // The move answered (the stepper shows it) and no prompt came with it.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // Testar funcionalidade stays pending in the chain, still creatable from Tarefas encadeadas.
  const main = await getJson<{ chain: { followups: { task: unknown }[] } }>(
    page,
    `/api/v1/tasks/${task.number}`,
  );
  expect(main.chain.followups[1]!.task).toBeNull();
});

test('the board switcher over a task tab lists only boards, not Automações', async ({ page }) => {
  await logIn(page, seed.userA);
  const title = 'Relatório mensal de contratos';
  const task = await postTask<{ number: number }>(page, {
    boardId: board.id,
    title,
  });
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('main').getByRole('link', { name: title }).click();
  // Regression: leaving the board right after opening it must not refetch "me" over the board
  // preference still being saved, which took the board tab away. Checked once, not polled.
  expect(await page.locator('.board-tab').count()).toBe(1);
  const taskUrl = new RegExp(`/tasks/${task.number}$`);
  await expect(page).toHaveURL(taskUrl);
  const screen = page.getByRole('main').locator('.task-screen');
  await expect(screen).toBeVisible();

  // The switcher (▾) lists the boards only, as in the prototype; Automações is behind the gear.
  await page.getByRole('button', { name: 'Trocar de quadro' }).click();
  const switcher = page.getByRole('navigation', { name: 'Quadros' });
  const currentBoard = switcher.locator('[role="gridcell"][aria-current="page"]');
  await expect(currentBoard).toBeVisible();
  await expect(currentBoard).toHaveAccessibleName(new RegExp(`^${boardName}`));
  // Its only buttons are the boards' ★ (+ Novo quadro was taken out at the user's request).
  await expect(
    switcher.getByRole('button', { name: /^(?!Favoritar |Remover .+ dos favoritos$)/ }),
  ).toHaveCount(0);
  await expect(switcher.getByText('Automações', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await expect(switcher).toHaveCount(0);
  await expect(page).toHaveURL(taskUrl);
  await expect(screen).toBeVisible();
  await expect(screen.getByRole('heading', { level: 1, name: title })).toBeVisible();
});

test('closing Automações with unsaved rule changes asks before discarding them', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setRuleThroughApi(page);
  await page.goto(`/boards/${board.id}`);
  const dialog = await openFromGear(page);
  const rule = dialog.getByRole('form', { name: 'Regra de Implementação Web' });
  const duration = rule.getByRole('textbox', { name: 'Duração máxima de Revisar o código' });
  await duration.fill('3h');
  await expect(rule.getByRole('status')).toHaveText('Alterações não salvas');

  // ×: asked first; "Continuar editando" keeps the change.
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Descartar as alterações nas regras?' });
  await ask.getByRole('button', { name: 'Continuar editando' }).click();
  await expect(ask).toHaveCount(0);
  await expect(duration).toHaveValue('3h');

  // Esc: asked again; Descartar closes without saving.
  await duration.press('Escape');
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  const saved = await getJson<{ items: { followups: FollowupItem[] }[] }>(
    page,
    `/api/v1/boards/${board.id}/chain-rules`,
  );
  expect(saved.items[0]!.followups[0]!.maxDurationMinutes).toBe(120);
});

test('from the new-task form, Automações opens on top and the form keeps what was typed', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setRuleThroughApi(page);
  await page.goto(`/boards/${board.id}`);
  // The top bar's button; the tab strip has another with the same name.
  await page.getByRole('button', { name: 'Nova tarefa' }).first().click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  const title = 'Exportar contratos em CSV';
  await form.getByRole('textbox', { name: 'Título da tarefa' }).fill(title);
  await pickIn(form, 'Tipo', 'Implementação Web');

  await form.getByRole('button', { name: 'Ver em Automações' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog).toBeVisible();
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    await expectAaContrast(page, `Automações over the new-task form (${theme})`);
    await page.screenshot({ path: screenshot(`automations-over-new-task-${theme}`) });
  }
  await dialog.getByRole('button', { name: 'Fechar' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Título da tarefa' })).toHaveValue(title);
  await expect(pickerField(form, 'Tipo')).toHaveText('Implementação Web');
});
