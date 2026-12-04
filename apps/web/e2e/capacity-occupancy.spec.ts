// The sprint Capacidade for a person on two sprints with delivered history (owner report,
// 2026-12-03, and design "B"): the hours count only this period's work, the ring shows them over
// the capacity, "O que já tem" lists the tasks behind them with what is worked and what is left
// of each (owner, 2026-12-03), and each suggestion says what the period becomes. All writes go to
// the throwaway e2e server.
// Screenshots in e2e/screenshots/capacity-occupancy/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/capacity-occupancy/${name}.png`, import.meta.url));

type Board = { id: string; name: string; stages: { id: string; timeBehaviour: string }[] };

async function ok(response: Promise<{ ok(): boolean; text(): Promise<string> }>) {
  const result = await response;
  expect(result.ok(), await result.text()).toBe(true);
}

async function sprintBoard(
  page: Page,
  name: string,
  memberId: string,
  startsOn: string,
  endsOn: string,
) {
  const board = await postJson<Board>(page, '/api/v1/boards', { name, memberIds: [memberId] });
  await ok(
    page.request.patch(`/api/v1/boards/${board.id}`, {
      data: { isSprint: true, sprintStartsOn: startsOn, sprintEndsOn: endsOn },
    }),
  );
  return board;
}

/** How much of a task's bar is worked and how much still to do, as parts of its width. */
async function barParts(task: Locator) {
  return task.locator('.task-share__bar').evaluate((bar) => {
    const width = (selector: string) =>
      bar.querySelector<HTMLElement>(selector)!.getBoundingClientRect().width;
    const whole = bar.getBoundingClientRect().width;
    const part = (selector: string) => Math.round((width(selector) / whole) * 1000) / 1000;
    return { worked: part('.task-share__worked'), remaining: part('.task-share__remaining') };
  });
}

for (const theme of ['dark', 'light'] as const)
  test(`Capacidade counts this sprint's work for a person on two sprints (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    const stamp = `${theme}-${Date.now().toString(36)}`;
    const password = 'uma-senha-longa-e2e';
    // A person of their own, so other specs' schedules and tasks never change these hours.
    const manager = await postJson<{ id: string; username: string; name: string }>(
      page,
      '/api/v1/users',
      {
        username: `occupancy-manager-${stamp}`,
        name: `Occupancy manager ${theme}`,
        role: 'admin',
        password,
      },
    );
    const felipe = await postJson<{ id: string; name: string }>(page, '/api/v1/users', {
      username: `occupancy-felipe-${stamp}`,
      name: `Felipe ${theme}`,
      role: 'member',
      password,
    });
    await logIn(page, { ...manager, password });
    await ok(page.request.patch('/api/v1/me/preferences', { data: { theme } }));
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
      name: `Occupancy client ${stamp}`,
    });
    const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
      clientId: client.id,
      name: `Occupancy project ${stamp}`,
    });

    // Sprint A, two weeks of 8 h days: 80 h. Sprint B shares its second week.
    const sprintA = await sprintBoard(
      page,
      `Sprint A ${stamp}`,
      felipe.id,
      '2026-11-02',
      '2026-11-13',
    );
    const sprintB = await sprintBoard(
      page,
      `Sprint B ${stamp}`,
      felipe.id,
      '2026-11-09',
      '2026-11-20',
    );
    await ok(
      page.request.put(`/api/v1/boards/${sprintA.id}/sprint-participants`, {
        data: { userIds: [felipe.id] },
      }),
    );
    const delivered =
      sprintA.stages.find((stage) => stage.timeBehaviour === 'done') ??
      (await postJson<{ id: string }>(page, `/api/v1/boards/${sprintA.id}/stages`, {
        name: 'Entregue',
        timeBehaviour: 'done',
      }));
    const task = (boardId: string, title: string, estimateMinutes: number | null) =>
      postJson<{ number: number }>(page, '/api/v1/tasks', {
        boardId,
        title,
        estimateMinutes,
        assigneeIds: [felipe.id],
        projectId: project.id,
      });
    const worked = (number: number, workedOn: string, minutes: number) =>
      ok(
        page.request.post(`/api/v1/tasks/${number}/time-entries`, {
          data: { userId: felipe.id, workedOn, durationSeconds: minutes * 60 },
        }),
      );
    const deliver = (number: number) =>
      ok(page.request.post(`/api/v1/tasks/${number}/move`, { data: { stageId: delivered.id } }));

    // History delivered before the sprint, as the Runrun.it import leaves it: counts nothing.
    for (const title of ['Histórico 1', 'Histórico 2', 'Histórico 3'])
      await deliver((await task(sprintA.id, title, 600)).number);
    // A board that is not a sprint: no period, so nothing here either.
    const kanban = await postJson<Board>(page, '/api/v1/boards', {
      name: `Kanban ${stamp}`,
      memberIds: [felipe.id],
    });
    await task(kanban.id, 'Importada aberta', 6000);

    const big = await task(sprintA.id, 'Integração do faturamento', 56 * 60);
    await worked(big.number, '2026-11-03', 120);
    const finished = await task(sprintA.id, 'Relatório entregue no sprint', 300);
    await worked(finished.number, '2026-11-04', 240);
    await deliver(finished.number);
    await task(sprintA.id, 'Ajuste pequeno', 60);
    await task(sprintA.id, 'Revisão rápida', 30);
    await task(sprintB.id, 'Tarefa do sprint B', 600);
    // An unassigned Backlog task that fits: 4 h more makes the sprint 88%. Its "[REVISÃO]" shows
    // as a chip.
    const suggested = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: sprintA.id,
      title: '[REVISÃO] Sugestão de 4 horas',
      estimateMinutes: 240,
      projectId: project.id,
    });

    await page.goto(`/boards/${sprintA.id}`);
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
    const row = dialog.locator('.capacity-person').filter({ hasText: felipe.name });
    // 56 h + 5 h (half of sprint B's task) + 4 h worked + 1 h + 30 min = 66h30 of 80 h.
    await expect(row.locator('summary')).toContainText('66h30');
    await expect(row.locator('summary')).toContainText('13h30');
    // 83%: the row's bar warns like the ring.
    await expect(row.locator('summary progress')).toHaveAttribute('data-level', 'warning');
    await row.locator('summary').click();

    const ring = row.getByRole('img', { name: /^Ocupação de Felipe/ });
    await expect(ring).toHaveAccessibleName(
      `Ocupação de ${felipe.name}: 66h30 de 80h (83%), 13h30 livres`,
    );
    await expect(row.locator('.occupancy-ring')).toHaveAttribute('data-level', 'warning');
    await expect(row.locator('.occupancy-ring__centre')).toContainText('66h30');
    await expect(row.locator('.occupancy-ring__centre')).toContainText('de 80h');

    const load = row.locator('.person-occupancy__load');
    await expect(load.getByRole('heading', { level: 4 })).toHaveText('O que já tem · 5 tarefas');
    const shown = load.locator('.task-share');
    await expect(shown).toHaveCount(3);
    await expect(shown.nth(0)).toContainText('Integração do faturamento');
    await expect(shown.nth(0).locator('.task-share__hours')).toHaveText('56h');
    await expect(shown.nth(0).locator('.task-share__progress')).toHaveText(
      '2h feitas · 54h restantes de 56h',
    );
    // The bar is the task itself: 2 h of 56 h solid, the 54 h left striped, nothing empty.
    const parts = await barParts(shown.nth(0));
    expect(parts.worked).toBeCloseTo(2 / 56, 2);
    expect(parts.worked + parts.remaining).toBeCloseTo(1, 2);
    await expect(shown.nth(1)).toContainText('Tarefa do sprint B');
    await expect(shown.nth(1).locator('.task-share__hours')).toHaveText('5h');
    // Another sprint's task keeps its whole remainder and says how much of it is this sprint's.
    await expect(shown.nth(1).locator('.task-share__progress')).toHaveText(
      `0h feitas · 10h restantes de 10h (5h neste sprint) · em ${sprintB.name}`,
    );
    await expect(shown.nth(2)).toContainText('Relatório entregue no sprint');
    await expect(shown.nth(2).locator('.task-share__hours')).toHaveText('4h');
    await expect(shown.nth(2).locator('.task-share__progress')).toHaveText('4h feitas · entregue');
    // Delivered after 4 h of 5 h: four fifths used, nothing left to do.
    expect(await barParts(shown.nth(2))).toEqual({ worked: 0.8, remaining: 0 });
    await expect(load.getByRole('link', { name: /Integração do faturamento/ })).toHaveAttribute(
      'href',
      `/tasks/${big.number}`,
    );
    await expect(load).not.toContainText('Histórico');
    await expect(load).not.toContainText('Importada aberta');

    const suggestion = row
      .locator('.capacity-suggestion')
      .filter({ hasText: 'Sugestão de 4 horas' });
    await expect(suggestion.locator('.capacity-tag')).toHaveText('Revisão');
    await expect(suggestion.locator('.capacity-suggestion__name')).toHaveText(
      'Sugestão de 4 horas',
    );
    await expect(suggestion.locator('.capacity-task-duration')).toHaveText('4h');
    await expect(
      suggestion.getByRole('img', {
        name: 'Com esta tarefa, a ocupação vai de 83% para 88%',
        exact: true,
      }),
    ).toContainText('83% → 88%');
    await expect(row.locator('.capacity-limit')).toHaveText('cabem 13h30');
    await dialog.screenshot({ path: screenshot(`dialog-${theme}`) });

    // The task opens in the window over Capacidade, which stays open behind it.
    await suggestion
      .getByRole('button', { name: `Abrir em janela a tarefa ${suggested.number}`, exact: true })
      .click();
    const taskWindow = page.getByRole('dialog', { name: `Tarefa ${suggested.number}` });
    await expect(taskWindow).toBeVisible();
    await expect(taskWindow).toContainText('Sugestão de 4 horas');
    await page.screenshot({ path: screenshot(`task-window-${theme}`) });
    await page.keyboard.press('Escape');
    await expect(taskWindow).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(suggestion).toBeVisible();

    // "Mover para mini janela" from there: the mini window floats over Capacidade and both stay
    // usable; Esc on the mini window closes only it.
    const openWindow = suggestion.getByRole('button', {
      name: `Abrir em janela a tarefa ${suggested.number}`,
      exact: true,
    });
    await openWindow.click();
    await taskWindow.getByRole('button', { name: 'Mover para mini janela' }).click();
    const miniWindow = page.getByRole('dialog', {
      name: `Tarefa #${suggested.number}`,
      exact: true,
    });
    await expect(miniWindow).toBeVisible();
    await expect(dialog).toBeVisible();
    const miniBar = miniWindow.locator('.mini-window__bar');
    await miniBar.click();
    await expect(miniBar).toBeFocused();
    await page.screenshot({ path: screenshot(`mini-window-${theme}`) });
    await openWindow.focus();
    await expect(openWindow).toBeFocused();
    await miniBar.focus();
    await page.keyboard.press('Escape');
    await expect(miniWindow).toBeHidden();
    await expect(dialog).toBeVisible();

    const more = load.getByRole('button', {
      name: '+ 2 tarefas · 1h30 (0h feitas · 1h30 restantes)',
      exact: true,
    });
    await more.click();
    await expect(shown).toHaveCount(5);
    await expect(shown.nth(4).locator('.task-share__progress')).toHaveText(
      '0h feitas · 0h30 restantes de 0h30',
    );
    await expect(
      load.getByRole('button', { name: 'Mostrar só as maiores', exact: true }),
    ).toHaveAttribute('aria-expanded', 'true');
    await dialog.screenshot({ path: screenshot(`dialog-all-tasks-${theme}`) });

    // The hint explains the same split the rows and the bar show.
    await load.getByRole('button', { name: 'Sobre O que já tem', exact: true }).hover();
    await expect(page.getByRole('tooltip')).toContainText('cheia, as horas já feitas');
    await row.locator('.person-occupancy').screenshot({ path: screenshot(`hint-${theme}`) });

    // Light mode: the block is a raised surface with a visible edge and a shadow.
    if (theme === 'light') {
      const surface = await row.locator('.person-occupancy').evaluate((element) => {
        const style = getComputedStyle(element);
        return { border: style.borderTopWidth, shadow: style.boxShadow };
      });
      expect(surface.border).toBe('1px');
      expect(surface.shadow).not.toBe('none');
    }
  });
