// Every select searches and opens downwards (owner rule 2026-12-08). The owner's example: "Projeto"
// in a task's Tarefas encadeadas, near the bottom of the screen, opened upwards over the form and
// had no search. Its list now opens below the field and filters as one types, ignoring accents,
// a client's name listing that client's projects. Screenshots in e2e/screenshots/searchable-selects/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { pickerField } from './support/pickers.js';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string }[] };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/searchable-selects/${name}.png`, import.meta.url));

/** A calendar day `days` from today, as the API takes sprint dates. */
function dayFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function boardWith(page: Page, body: Record<string, unknown>, stages: string[]) {
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', body);
  for (const name of stages) {
    await postJson(page, `/api/v1/boards/${created.id}/stages`, {
      name,
      timeBehaviour: 'counting',
    });
  }
  return getJson<Board>(page, `/api/v1/boards/${created.id}`);
}

/**
 * A task on an Especificação board whose "Criar em outro quadro" rule acts on it, so its Tarefas
 * encadeadas show Projeto; and two clients with projects to choose from, one with accents.
 */
async function taskWithProjectField(page: Page, label: string): Promise<number> {
  const specType = await postJson<{ id: string }>(page, '/api/v1/task-types', {
    name: `Especificação ${label}`,
  });
  // The task waits in Em planejamento; the rule acts only once it reaches Entregue.
  const spec = await boardWith(page, { name: `Especificação ${label}` }, [
    'Em planejamento',
    'Entregue',
  ]);
  await boardWith(
    page,
    {
      name: `Sprint ${label} 1`,
      isSprint: true,
      sprintStartsOn: dayFromToday(-3),
      sprintEndsOn: dayFromToday(8),
    },
    ['Fazendo'],
  );
  await postJson(page, `/api/v1/boards/${spec.id}/automations`, {
    name: 'Especificação pronta → Sprint',
    isEnabled: true,
    triggerStageId: spec.stages.find((stage) => stage.name === 'Entregue')!.id,
    taskTypeId: specType.id,
    targetMode: 'current_sprint',
    targetNameStem: `Sprint ${label}`,
    targetBoardId: null,
    createdTypeId: await typeId(page, 'Implementação Web'),
    missingEstimatePolicy: 'create_and_warn',
  });
  const clients = [
    { name: `Informática Modelo ${label}`, projects: ['Customização', 'Versão Customizada'] },
    { name: `Loja Exemplo ${label}`, projects: ['Portal do Cliente'] },
  ];
  for (const client of clients) {
    const created = await postJson<{ id: string }>(page, '/api/v1/clients', { name: client.name });
    for (const name of client.projects) {
      await postJson(page, '/api/v1/projects', { clientId: created.id, name: `${name} ${label}` });
    }
  }
  const task = await postTask<{ number: number }>(page, {
    boardId: spec.id,
    title: `Projeto no fim da tela ${label}`,
    typeId: specType.id,
  });
  return task.number;
}

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

for (const theme of ['dark', 'light'] as const) {
  test(`Projeto near the bottom of the screen opens below its field and filters (${theme})`, async ({
    page,
  }) => {
    await setTheme(page, theme);
    const label = `selects ${theme}`;
    const number = await taskWithProjectField(page, label);
    await page.goto(`/tasks/${number}`);

    const project = pickerField(page.locator('body'), 'Projeto');
    await expect(project).toHaveText(`Projeto desta tarefa (${seed.project.name})`);
    // The field at the very bottom of the window, where the owner saw its list open upwards.
    await project.evaluate((field) => field.scrollIntoView({ block: 'end' }));
    await project.click();

    const list = page.getByRole('listbox', { name: 'Projeto', exact: true });
    await expect(list).toBeVisible();
    const fieldBox = (await project.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(listBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await page.screenshot({ path: screenshot(`projeto-open-${theme}`) });

    // Accents ignored, and a client's name lists its projects under it. Each search also names the
    // theme, as the other theme's run left its own clients in the same database.
    const search = page.getByRole('combobox', { name: 'Digite para procurar...' });
    await search.fill(`informatica ${theme}`);
    await expect(list.getByRole('group')).toHaveCount(1);
    await expect(list.getByRole('group')).toHaveAccessibleName(`Informática Modelo ${label}`);
    await expect(list.getByRole('option')).toHaveText([
      `Customização ${label}`,
      `Versão Customizada ${label}`,
    ]);
    // Every word counts, in any order, in the project's name or its client's.
    await search.fill(`portal exemplo ${theme}`);
    await expect(list.getByRole('option')).toHaveText([`Portal do Cliente ${label}`]);
    await search.fill('nenhum projeto assim');
    await expect(list.getByRole('option')).toHaveCount(0);
    await expect(page.getByText('Nada encontrado.')).toBeVisible();
    await search.fill(`versao ${theme}`);
    await expect(list.getByRole('option')).toHaveText([`Versão Customizada ${label}`]);
    await page.screenshot({ path: screenshot(`projeto-filtered-${theme}`) });

    // Enter picks the highlighted option and saves it for the rule's task.
    await search.press('Enter');
    await expect(list).toHaveCount(0);
    await expect(project).toHaveText(`Versão Customizada ${label}`);
    await expect(page.getByText('as Tarefas seguintes da tarefa criada vão junto')).toBeVisible();
  });
}
