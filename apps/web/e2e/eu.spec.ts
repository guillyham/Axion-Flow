// The Eu screen (/eu, eu.dc.html): the screen loads, the lists show the person's real tasks, the
// Ajustar dialog opens, and everything works from the keyboard. The checklist and file counts
// have no API yet (src/pending/), so those parts show their empty states; the person's own task
// order is covered by eu-priorities.spec.ts. Perfis de permissão is a tab of the
// Configurações panel now; config-panel.spec.ts covers it.
import { expect, test, type Page } from '@playwright/test';
import { searchAdjust } from './support/adjust.js';
import { pickerField, pickIn } from './support/pickers.js';
import { getJson, logIn, people, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

async function newTask(page: Page, data: Record<string, unknown>): Promise<Task> {
  return postTask<Task>(page, { boardId: seed.boardId, ...data });
}

function euList(page: Page, name: string) {
  return page.getByRole('list', { name });
}

/**
 * Narrows Eu's list to `text`, as a person looks a task up. The specs share Ana, whose open tasks
 * run past the list's first page of 30, and a new task without a due date sorts last.
 */
async function searchEu(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(text);
}

test.describe('Eu', () => {
  test('the screen loads with the person, the sub-tabs and the list', async ({ page }) => {
    await logIn(page, seed.userA);
    await page.goto('/eu');
    await expect(page.getByRole('heading', { level: 1, name: seed.userA.name })).toBeVisible();
    await expect(page.getByText('Nenhuma tarefa contando agora')).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Suas tarefas' }).getByRole('tab');
    await expect(tabs).toHaveText([
      /^Tarefas para mim/,
      /^Que criei/,
      /^Que sigo/,
      'Tempo',
      'Automações',
    ]);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(euList(page, 'Tarefas para mim')).toBeVisible();
  });

  // The user's change (2026-11-29): Eu keeps the board the person was on in the strip, as
  // Equipes does, instead of an Eu tab in its place.
  test('on Eu the strip keeps the board tab the person was on, and has no Eu tab', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await page.goto(`/boards/${seed.boardId}`);
    const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
    await expect(strip.getByRole('link', { name: seed.boardName })).toBeVisible();

    await page.getByRole('banner').getByRole('link', { name: 'Eu', exact: true }).click();
    await expect(page).toHaveURL(/\/eu$/);
    await expect(strip.getByRole('link', { name: seed.boardName })).toBeVisible();
    await expect(strip.getByRole('link', { name: seed.boardName })).not.toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(strip.getByRole('link', { name: 'Eu', exact: true })).toHaveCount(0);
    await expect(strip.getByRole('button', { name: 'Nova tarefa' })).toHaveCount(0);

    // The board tab goes back to the board.
    await strip.getByRole('link', { name: seed.boardName }).click();
    await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  });

  test('"Tarefas para mim" and "Que criei" show my real tasks, and only mine', async ({
    page,
    browser,
  }) => {
    await logIn(page, seed.userA);
    const { ana, marcio } = await people(page);
    const mine = await newTask(page, { title: 'Eu: revisar o contrato', assigneeIds: [ana.id] });
    const forMarcio = await newTask(page, {
      title: 'Eu: tarefa do Márcio',
      assigneeIds: [marcio.id],
    });
    // Márcio creates one for Ana: hers to do, not hers in "Que criei".
    const other = await browser.newContext();
    const marcioPage = await other.newPage();
    await logIn(marcioPage, seed.userB);
    const fromMarcio = await newTask(marcioPage, {
      title: 'Eu: pedido do Márcio',
      assigneeIds: [ana.id],
    });
    await other.close();

    await page.goto('/eu');
    const forMe = euList(page, 'Tarefas para mim');
    await searchEu(page, mine.title);
    await expect(forMe.getByRole('link', { name: `#${mine.number} ${mine.title}` })).toBeVisible();
    await searchEu(page, fromMarcio.title);
    await expect(forMe.getByText(fromMarcio.title)).toBeVisible();
    await searchEu(page, forMarcio.title);
    await expect(forMe.getByText(forMarcio.title)).toHaveCount(0);
    await searchEu(page, '');

    await page.getByRole('tab', { name: /^Que criei/ }).click();
    const created = euList(page, 'Que criei');
    await expect(created.getByText(mine.title)).toBeVisible();
    await expect(created.getByText(forMarcio.title)).toBeVisible();
    await expect(created.getByText(fromMarcio.title)).toHaveCount(0);

    // The search narrows the list by title or number. Not "one row left": other specs' tasks can
    // hold the same digits in their titles (regression: "17" also matched "… 52817 …").
    await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(String(mine.number));
    await expect(created.getByText(mine.title)).toBeVisible();
    await expect(created.getByText(forMarcio.title)).toHaveCount(0);
  });

  // The title follows "Ao abrir uma tarefa" (eu-task-open-preference.regression.spec.ts covers
  // both choices); with the default it goes to the task's tab.
  test('a title opens its tab; ✓ delivers the task and it leaves "Abertas"', async ({ page }) => {
    await logIn(page, seed.userA);
    const { ana } = await people(page);
    const task = await newTask(page, { title: 'Eu: entregar pela lista', assigneeIds: [ana.id] });
    await page.goto('/eu');
    const forMe = euList(page, 'Tarefas para mim');
    await searchEu(page, task.title);

    await forMe.getByRole('link', { name: `#${task.number} ${task.title}` }).click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
    await expect
      .poll(
        async () =>
          (await getJson<{ preferences: { taskTabs: number[] } }>(page, '/api/v1/auth/me'))
            .preferences.taskTabs,
      )
      .toContain(task.number);
    await page.goto('/eu');
    await searchEu(page, task.title);

    await forMe.getByRole('button', { name: `Entregar a tarefa ${task.number}` }).click();
    await expect(forMe.getByText(task.title)).toHaveCount(0);
    await pickIn(page.locator('body'), 'Situação', 'Entregues');
    await expect(forMe.getByText(task.title)).toBeVisible();
  });

  // Owner, 2026-12-09: Entregues showed the due day, and the task screen no delivery date at all.
  test('a delivered task shows when it was delivered, in Entregues and on its screen', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    const { ana } = await people(page);
    const task = await newTask(page, { title: 'Eu: data de entrega', assigneeIds: [ana.id] });
    await page.goto('/eu');
    const forMe = euList(page, 'Tarefas para mim');
    await searchEu(page, task.title);
    const today = new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    }).format(new Date());

    await forMe.getByRole('button', { name: `Entregar a tarefa ${task.number}` }).click();
    await pickIn(page.locator('body'), 'Situação', 'Entregues');
    const row = forMe.locator('.eu-row', { hasText: task.title });
    await expect(row.locator('.eu-due')).toHaveText(`entregue ${today}`);

    await page.goto(`/tasks/${task.number}`);
    const delivered = page.getByRole('group', { name: 'Entregue em' });
    await expect(delivered).toContainText(today);
  });

  // Owner, 2026-12-21: the open tasks ran off the right edge, with an ENTREGA column the owner
  // only wants where delivered tasks show.
  test('"Abertas" has no ENTREGA column; "Entregues" and "Todas" do', async ({ page }) => {
    await logIn(page, seed.userA);
    const { ana } = await people(page);
    const task = await newTask(page, {
      title: 'Eu: coluna ENTREGA',
      assigneeIds: [ana.id],
      desiredDueAt: '2026-11-20T15:00:00.000Z',
    });
    await page.goto('/eu');
    const forMe = euList(page, 'Tarefas para mim');
    const headings = page.locator('.eu-list__head');
    await searchEu(page, task.title);
    const row = forMe.locator('.eu-row', { hasText: task.title });

    await expect(row).toBeVisible();
    await expect(headings).not.toContainText('ENTREGA');
    await expect(row.locator('.eu-due')).toHaveCount(0);
    // The ✓ at the end of the row is inside the list, not past its right edge.
    const deliver = forMe.getByRole('button', { name: `Entregar a tarefa ${task.number}` });
    const listBox = (await forMe.boundingBox())!;
    const deliverBox = (await deliver.boundingBox())!;
    expect(deliverBox.x + deliverBox.width).toBeLessThanOrEqual(listBox.x + listBox.width);

    await pickIn(page.locator('body'), 'Situação', 'Todas');
    await expect(headings).toContainText('ENTREGA');
    await expect(row.locator('.eu-due')).toBeVisible();

    await deliver.click();
    await pickIn(page.locator('body'), 'Situação', 'Entregues');
    await expect(headings).toContainText('ENTREGA');
    await expect(row.locator('.eu-due')).toContainText('entregue');
  });

  test('Tempo: the week, the day records and the Ajustar dialog', async ({ page }) => {
    await logIn(page, seed.userA);
    const { ana } = await people(page);
    const task = await newTask(page, { title: 'Eu: horas a ajustar', assigneeIds: [ana.id] });
    await page.goto('/eu');
    await page.getByRole('tab', { name: 'Tempo' }).click();

    const week = page.getByRole('region', { name: 'Semana' });
    await expect(week.getByText(/Meta diária/)).toBeVisible();
    await expect(week.getByRole('button', { name: /^Ver registros de/ })).toHaveCount(7);
    await expect(week.getByRole('button', { name: 'Próxima semana' })).toBeDisabled();
    // Other specs may have recorded time today; this freshly created task has none.
    await expect(page.getByRole('link', { name: task.title, exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Ajustar este dia' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
    await expect(dialog).toBeVisible();
    const save = dialog.getByRole('button', { name: /^Salvar/ });
    await expect(save).toBeDisabled();
    // Ana's tasks run past the dialog's first page of 30: look this one up.
    await searchAdjust(page, dialog, task.title);

    // + opens the editor; 1h30 becomes a change waiting to be saved.
    await dialog.getByRole('button', { name: `Adicionar horas na tarefa ${task.number}` }).click();
    await dialog.getByRole('textbox', { name: 'ADICIONAR' }).fill('1h30');
    await pickIn(dialog, 'Etapa', 'Trabalhando');
    await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
    const row = dialog.getByRole('listitem').filter({ hasText: task.title });
    await expect(row).toContainText('+1h30');
    await expect(row).toContainText('1h30');
    await expect(dialog.getByText('+1h30 em 1 tarefa, ainda não salvo')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Salvar 1 ajuste' })).toBeEnabled();
    await dialog
      .getByRole('button', { name: `Desfazer o ajuste da tarefa ${task.number}` })
      .click();
    await expect(dialog.getByRole('button', { name: 'Salvar ajustes' })).toBeDisabled();

    // A wrong duration is refused with the format that works.
    await dialog.getByRole('button', { name: `Adicionar horas na tarefa ${task.number}` }).click();
    await dialog.getByRole('textbox', { name: 'ADICIONAR' }).fill('1:75');
    await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Use horas:minutos, como 1:30.');

    await dialog.getByRole('tab', { name: 'Justificar o dia' }).click();
    await expect(dialog.getByRole('radiogroup', { name: 'Motivo' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Salvar justificativa' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toHaveCount(0);

    // Each day's Ajustar opens the same dialog for that day.
    await week.getByRole('button', { name: 'Ajustar' }).first().click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('keyboard: sub-tabs, pickers and the dialog work without a mouse', async ({ page }) => {
    await logIn(page, seed.userA);
    await page.goto('/eu');
    const first = page.getByRole('tab', { name: /^Tarefas para mim/ });
    await first.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /^Que criei/ })).toBeFocused();
    await expect(page.getByRole('tab', { name: /^Que criei/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Situação: Enter opens it on the chosen option with the search box focused, arrows walk it,
    // Enter picks; focus goes back to the field.
    const situation = pickerField(page.locator('body'), 'Situação');
    await situation.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox', { name: /^Digite para procurar/ })).toBeFocused();
    await expect(page.getByRole('option', { name: 'Abertas' })).toHaveAttribute(
      'data-highlighted',
      'true',
    );
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(situation).toHaveText('Entregues');
    await expect(situation).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Situação', exact: true })).toHaveCount(0);
    await expect(situation).toBeFocused();

    await page.getByRole('tab', { name: /^Que criei/ }).focus();
    // Arrows wrap through the personal automations tab before Tempo.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Automações' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Tempo' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Semana anterior' })).toBeFocused();

    const adjustDay = page.getByRole('button', { name: 'Ajustar este dia' });
    await adjustDay.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Ajustar registros' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});
