// The sprint balance in Capacidade (owner, 2026-12-03): capacity − work with someone − work with
// nobody = what is left, as the owner's spreadsheet counted it. Developers do implementation and
// review, the tester only test, so the tester's hours and the test work stay out of the count.
// Planejamento hours of another board's task, for the task its rule will create here, are planned.
// Each task type is its own share of the bar, in the colour of its Tipo chip (owner, 2026-12-04:
// "use the actual tipos"), with the team trial's type names. A small table says each figure once.
// All writes go to the throwaway e2e server.
// Screenshots in e2e/screenshots/capacity-balance/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { createPerson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/capacity-balance/${name}.png`, import.meta.url));

async function ok(response: Promise<{ ok(): boolean; text(): Promise<string> }>) {
  const result = await response;
  expect(result.ok(), await result.text()).toBe(true);
}

type Person = { id: string; name: string; username: string };

async function person(page: Page, stamp: string, name: string, role = 'member') {
  return createPerson<Person>(page, {
    username: `balance-${name.toLowerCase()}-${stamp}`,
    name: `${name} ${stamp}`,
    role,
    password: 'uma-senha-longa-e2e',
  });
}

/** A team doing only `taskTypeIds`, with `people` in it. */
async function team(page: Page, name: string, people: Person[], taskTypeIds: string[]) {
  const created = await postJson<{ id: string }>(page, '/api/v1/teams', { name });
  for (const member of people)
    await postJson(page, `/api/v1/teams/${created.id}/members`, { userId: member.id });
  await ok(page.request.put(`/api/v1/teams/${created.id}/task-types`, { data: { taskTypeIds } }));
}

type TaskType = { id: string; name: string; color: string };

// The types these tests make carry the team trial's names ("Implementação Web 1a2b"), so the other
// specs' type pickers would list them beside the seed's types. Types are never deleted (spec §24):
// hiding them takes them out of every picker.
const typesMade: string[] = [];

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  for (const id of typesMade)
    await ok(page.request.patch(`/api/v1/task-types/${id}`, { data: { isHidden: true } }));
  await page.close();
});

/** The colour as the browser draws it, to compare with a computed background. */
async function drawn(page: Page, color: string): Promise<string> {
  return page.evaluate((value) => {
    const probe = document.createElement('span');
    probe.style.background = value;
    document.body.append(probe);
    const result = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return result;
  }, color);
}

/** Each row of a table as the text of its cells; a type's cell is its name alone. */
async function tableRows(table: Locator) {
  return table.locator('tr').evaluateAll((rows) =>
    rows.map((row) =>
      [...row.querySelectorAll('th, td')].map((cell) => {
        const name = cell.querySelector('.capacity-balance__name') ?? cell;
        return (name.textContent ?? '').trim();
      }),
    ),
  );
}

for (const theme of ['dark', 'light'] as const)
  test(`Capacidade reads as a subtraction, with the tester apart (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    const stamp = `${theme}-${Date.now().toString(36)}`;
    const manager = await person(page, stamp, 'Manager', 'admin');
    const guilherme = await person(page, stamp, 'Guilherme');
    const everton = await person(page, stamp, 'Everton');
    const tavares = await person(page, stamp, 'Tavares');
    await logIn(page, { ...manager, password: 'uma-senha-longa-e2e' });
    await ok(page.request.patch('/api/v1/me/preferences', { data: { theme } }));
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
      name: `Balance client ${stamp}`,
    });
    const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
      clientId: client.id,
      name: `Balance project ${stamp}`,
    });
    // Two weeks of 8 h days: 80 h each.
    const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Sprint 58 ${stamp}`,
      memberIds: [guilherme.id, everton.id, tavares.id],
      isSprint: true,
      sprintStartsOn: '2026-11-02',
      sprintEndsOn: '2026-11-13',
    });
    await ok(
      page.request.put(`/api/v1/boards/${board.id}/sprint-participants`, {
        data: { userIds: [guilherme.id, everton.id, tavares.id] },
      }),
    );
    // The team trial's types, each with its own colour; Testar… is test work.
    const newType = async (name: string, color: string, workKind: string | null = null) => {
      const type = await postJson<TaskType>(page, '/api/v1/task-types', {
        name: `${name} ${stamp}`,
        color,
        workKind,
      });
      typesMade.push(type.id);
      return type;
    };
    const developmentType = await newType('Implementação Web', '#2563EB');
    const webType = await newType('Implementação Web - Web Service', '#7C3AED');
    const reviewType = await newType('Revisar o código', '#16A34A');
    const testingType = await newType('Testar funcionalidade - simples', '#CA8A04', 'test');
    const [development, web, review, testing] = [
      developmentType,
      webType,
      reviewType,
      testingType,
    ].map((type) => type.id);
    await team(page, `Desenvolvimento ${stamp}`, [guilherme, everton], [development!, review!]);
    // Follow-ups and rules need a chainable type, which only the import makes: the seed's Revisão,
    // with no colour of its own, so its share is the neutral one.
    const chainedReview = await typeId(page, 'Revisão');
    await team(page, `Qualidade ${stamp}`, [tavares], [testing!]);
    const task = (title: string, input: Record<string, unknown>) =>
      postTask(page, {
        boardId: board.id,
        projectId: project.id,
        title,
        ...input,
      });
    await task('Tela de login', {
      typeId: development,
      estimateMinutes: 600,
      assigneeIds: [guilherme.id],
    });
    await task('Relatório de horas', {
      typeId: development,
      estimateMinutes: 1800,
      assigneeIds: [everton.id],
    });
    await task('[REVISÃO] Importador', { typeId: review, estimateMinutes: 420 });
    await task('Filtro por cliente', {
      typeId: web,
      estimateMinutes: 360,
      followups: [{ typeId: chainedReview, maxDurationMinutes: 180 }],
    });
    await task('[TESTE] Tela de login', {
      typeId: testing,
      estimateMinutes: 360,
      assigneeIds: [tavares.id],
    });
    await task('[TESTE] Importador', { typeId: testing, estimateMinutes: 120 });
    // Planejamento on another board: 2 h of Revisão for the task its rule will create here.
    const planning = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: `Planejamento ${stamp}`,
    });
    // The rule runs when the story enters this column, which it has not yet.
    const readyForReview = await postJson<{ id: string }>(
      page,
      `/api/v1/boards/${planning.id}/stages`,
      { name: 'Pronto para revisão' },
    );
    const rule = await postJson<{ id: string }>(page, `/api/v1/boards/${planning.id}/automations`, {
      name: 'Revisar no sprint',
      isEnabled: true,
      triggerStageId: readyForReview.id,
      taskTypeId: null,
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: board.id,
      createdTypeId: chainedReview,
      missingEstimatePolicy: 'create_and_warn',
    });
    const story = await postTask<{ number: number }>(page, {
      boardId: planning.id,
      projectId: project.id,
      title: 'História planejada',
    });
    await ok(
      page.request.put(`/api/v1/tasks/${story.number}/planned-estimates/${chainedReview}`, {
        data: { estimateMinutes: 120 },
      }),
    );

    await page.goto(`/boards/${board.id}`);
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
    const balance = dialog.getByRole('region', { name: 'Capacidade do sprint', exact: true });

    // 160 h of the two developers − 40 h assigned − 18 h nobody has = 102 h.
    await expect(balance.locator('.capacity-balance__term')).toHaveText([
      /^160h\s*capacidade/,
      /^−40h\s*com responsável/,
      /^−18h\s*sem responsável/,
      /^=102h\s*sobram$/,
    ]);
    const bar = balance.getByRole('img', { name: /de capacidade/ });
    await expect(bar).toHaveAccessibleName(
      '160h de capacidade: 40h com responsável, 13h sem responsável, 5h previstas, sobram 102h',
    );
    // One share per type, in the type's colour; the test work is a bar of its own beside it.
    const share = (type: TaskType, part: string) =>
      balance.locator(`[data-type="${type.name}"][data-part="${part}"]`);
    const fill = (part: Locator) =>
      part.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(await fill(share(developmentType, 'assigned'))).toBe(
      await drawn(page, developmentType.color),
    );
    await expect(bar.locator(`[data-type="${reviewType.name}"]`)).toHaveCount(3);
    // What is left is the bar's last part, reaching its right edge.
    const gap = await bar.evaluate((element) => {
      const inner = element.getBoundingClientRect().left + element.clientLeft + element.clientWidth;
      return inner - element.lastElementChild!.getBoundingClientRect().right;
    });
    expect(Math.abs(gap)).toBeLessThan(1);
    await expect(bar.locator(':scope > :last-child')).toHaveAttribute('data-part', 'free');
    await expect(bar.locator(`[data-type="${testingType.name}"]`)).toHaveCount(0);
    const apartBar = balance.getByRole('img', {
      name: 'Trabalho à parte: 8h, fora das horas do sprint',
    });
    expect(await fill(apartBar.locator('[data-part="assigned"]'))).toBe(
      await drawn(page, testingType.color),
    );

    // The table: one row per type, the biggest first, each figure once; the work apart below.
    const typesTable = balance.getByRole('table', { name: 'Horas por tipo de tarefa' });
    const header = ['Tipo', 'com responsável', 'sem responsável', 'previstas', 'total'];
    await expect(tableRows(typesTable)).resolves.toEqual([
      header,
      [developmentType.name, '40h', '—', '—', '40h'],
      [reviewType.name, '—', '7h', '—', '7h'],
      [webType.name, '—', '6h', '—', '6h'],
      ['Revisão', '—', '—', '5h', '5h'],
      ['À parte', '6h', '2h', '—', '8h'],
    ]);
    const dots = await typesTable
      .locator('.capacity-balance__type-row .capacity-balance__swatch')
      .evaluateAll((swatches) => swatches.map((dot) => getComputedStyle(dot).backgroundColor));
    expect(dots).toEqual([
      await drawn(page, developmentType.color),
      await drawn(page, reviewType.color),
      await drawn(page, webType.color),
      await drawn(page, 'var(--color-work-other)'),
    ]);
    await expect(typesTable.locator('.capacity-balance__outside')).toHaveText(
      /^fora das horas do sprint/,
    );
    const apartTypes = typesTable.getByRole('button', { name: 'Ver À parte por tipo' });
    await expect(apartTypes).toHaveText('ver o tipo');
    await apartTypes.click();
    await expect(tableRows(typesTable)).resolves.toEqual([
      header,
      [developmentType.name, '40h', '—', '—', '40h'],
      [reviewType.name, '—', '7h', '—', '7h'],
      [webType.name, '—', '6h', '—', '6h'],
      ['Revisão', '—', '—', '5h', '5h'],
      ['À parte', '6h', '2h', '—', '8h'],
      [testingType.name, '6h', '2h', '—', '8h'],
    ]);
    // Sem responsável: one total; its types are in the table, not listed again.
    const unassigned = dialog.locator('.capacity-unassigned');
    await expect(unassigned).toContainText('por tipo na tabela acima');
    await expect(unassigned).not.toContainText(reviewType.name);
    await expect(unassigned.locator('.capacity-unassigned__total')).toHaveText('−18h');
    // The tester is listed under À parte, below the counted people.
    const apartPeople = dialog.locator('.capacity-people-list--apart');
    await expect(apartPeople.locator('.capacity-person')).toHaveCount(1);
    await expect(apartPeople.locator('.capacity-person__apart')).toContainText(
      `${testingType.name}, fora da conta do sprint`,
    );

    // The same colour as the type's chip on the board's card.
    await page.keyboard.press('Escape');
    const chip = page
      .getByRole('article', { name: /^#\d+ Tela de login/ })
      .locator('.type-chip--coloured');
    const chipColour = await chip.evaluate((element) =>
      getComputedStyle(element).getPropertyValue('--type-color').trim(),
    );
    expect(chipColour.toLowerCase()).toBe(developmentType.color.toLowerCase());
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    await dialog.screenshot({ path: screenshot(`dialog-${theme}`) });
    await balance.screenshot({ path: screenshot(`balance-${theme}`) });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await dialog.screenshot({ path: screenshot(`dialog-mobile-${theme}`) });

    // Once the rule creates the Revisão on the sprint, its 2 h are a task nobody has: they move
    // from planned to unassigned and count once. The rule waits for the person who moved the story
    // to say Criar (owner, 2026-12-10).
    await ok(
      page.request.post(`/api/v1/tasks/${story.number}/move`, {
        data: { stageId: readyForReview.id },
      }),
    );
    await postJson(page, `/api/v1/tasks/${story.number}/rule-tasks/${rule.id}`, {});
    await expect
      .poll(async () => {
        const response = await page.request.get(`/api/v1/boards/${board.id}/capacity`);
        const { balance } = (await response.json()) as {
          balance: { unassignedMinutes: number; plannedMinutes: number; freeMinutes: number };
        };
        return balance;
      })
      .toEqual(
        expect.objectContaining({ unassignedMinutes: 900, plannedMinutes: 180, freeMinutes: 6120 }),
      );
  });
