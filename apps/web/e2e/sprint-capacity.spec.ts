// All writes go to the throwaway e2e server. Headless browser input never controls the OS cursor.
import { test, expect } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { fileURLToPath } from 'node:url';
import { logIn, postJson, people, getJson, seed } from './support/session.js';
import type { BoardCapacityResponse } from '@rr/shared';
import { openCompanySettings } from './support/settings.js';

test('team types are editable in settings and over-allocation only warns in assignment pickers', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { marcio, ana } = await people(page);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Capacity picker',
    memberIds: [marcio.id],
  });
  expect(
    (
      await page.request.patch(`/api/v1/boards/${board.id}`, {
        data: { isSprint: true, sprintStartsOn: '2026-11-02', sprintEndsOn: '2026-11-15' },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.put(`/api/v1/boards/${board.id}/sprint-participants`, {
        data: { userIds: [ana.id, marcio.id] },
      })
    ).ok(),
  ).toBe(true);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: 'Picker types team' });
  const settings = await openCompanySettings(page);
  await settings.getByRole('tab', { name: 'Equipes', exact: true }).click();
  const row = settings.locator('.settings-row').filter({ hasText: 'Picker types team' });
  await row.getByRole('button', { name: 'Tipos de tarefa da equipe', exact: true }).click();
  const types = page.getByRole('dialog', {
    name: 'Tipos de tarefa da equipe · Picker types team',
    exact: true,
  });
  await types.getByRole('checkbox', { name: 'Teste', exact: true }).check();
  await types.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(types).toBeHidden();
  const saved = await getJson<{ taskTypeIds: string[] }>(
    page,
    `/api/v1/teams/${team.id}/task-types`,
  );
  expect(saved.taskTypeIds).toHaveLength(1);
  await page.keyboard.press('Escape');
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Capacity warning',
    estimateMinutes: 6000,
  });
  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('button', { name: 'Alocar pessoas', exact: true }).click();
  const option = page.locator('.people-menu__item').filter({ hasText: marcio.name });
  await expect(option).toContainText('80h livres');
  await expect(option).toContainText('excede em 20h');
  await option.getByRole('checkbox').check();
  await expect
    .poll(async () =>
      (
        await getJson<{ assignees: { id: string }[] }>(page, `/api/v1/tasks/${task.number}`)
      ).assignees.map((person) => person.id),
    )
    .toContain(marcio.id);
  await expect(option).toContainText('−20h livres');
  await expect(option).toContainText('excede em 20h');
  await page.keyboard.press('Escape');
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa', exact: true });
  await form.getByRole('combobox', { name: /^Quadro/ }).click();
  await form.getByRole('option', { name: 'Capacity picker', exact: true }).click();
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await form.getByRole('textbox', { name: 'Estimativa', exact: true }).fill('1:00');
  await form.getByRole('button', { name: /^Alocados/ }).click();
  const newOption = form.locator('.people-menu__item').filter({ hasText: marcio.name });
  await expect(newOption).toContainText('excede em 21h');
  await expect(newOption.getByRole('checkbox')).toBeEnabled();
});

for (const theme of ['dark', 'light'] as const)
  test(`sprint capacity, Equipes assignment and live estimate update (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    // Dedicated participants keep other specs' saved schedules from changing these expected hours.
    const password = 'uma-senha-longa-e2e';
    const stamp = Date.now().toString(36);
    const manager = await postJson<{ id: string; username: string; name: string }>(
      page,
      '/api/v1/users',
      {
        username: `capacity-manager-${theme}-${stamp}`,
        name: `Capacity manager ${theme}`,
        role: 'admin',
        password,
      },
    );
    const marcio = await postJson<{ id: string; name: string }>(page, '/api/v1/users', {
      username: `capacity-member-${theme}-${stamp}`,
      name: `Capacity member ${theme}`,
      role: 'member',
      password,
    });
    await logIn(page, { ...manager, password });
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const board = await postJson<{ id: string; name: string }>(page, '/api/v1/boards', {
      name: `Capacity ${theme}`,
      memberIds: [marcio.id],
    });
    const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
      name: `Capacity people ${theme}`,
    });
    await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: marcio.id });
    const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
      name: `Capacity client ${theme}`,
    });
    const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
      clientId: client.id,
      name: `Capacity project ${theme}`,
    });
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 13);
    await page.goto('/boards');
    await page.getByRole('button', { name: `Opções do quadro ${board.name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Configurações', exact: true }).click();
    const dates = page.getByRole('dialog', { name: 'Configurações do quadro' });
    await dates.getByRole('switch', { name: 'Este quadro é um sprint' }).check();
    await expect(dates.getByRole('button', { name: 'Salvar', exact: true })).toBeDisabled();
    await dates.getByLabel('Início', { exact: true }).fill(today);
    await dates.getByLabel('Fim', { exact: true }).fill(end.toISOString().slice(0, 10));
    await dates.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(dates.getByRole('status')).toHaveText('Salvo.');
    await dates.getByRole('button', { name: 'Fechar' }).click();
    await expect(dates).toBeHidden();
    expect(
      (
        await page.request.put(`/api/v1/boards/${board.id}/sprint-participants`, {
          data: { userIds: [manager.id, marcio.id] },
        })
      ).ok(),
    ).toBe(true);
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: board.id,
      title: `Suggested ${theme}`,
      projectId: project.id,
      estimateMinutes: 120,
    });
    await page.goto(`/boards/${board.id}`);
    await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
    const boardPanel = page.getByRole('dialog', { name: 'Capacidade', exact: true });
    await expect(boardPanel.locator('.modal__header time')).toHaveCount(2);
    await expect(boardPanel.locator('.capacity-sprint h3')).toHaveCount(0);
    await expect(boardPanel.locator('.capacity-balance')).toContainText('160h');
    await expect(boardPanel.locator('.capacity-balance')).toContainText('158h');
    await boardPanel.locator('summary').filter({ hasText: marcio.name }).click();
    await expect(boardPanel).toContainText(`Suggested ${theme}`);
    const personRow = boardPanel.locator('.capacity-person').filter({ hasText: marcio.name });
    await expect(personRow.locator('.capacity-limit')).toHaveText('cabem 80h');
    await personRow
      .getByRole('button', { name: 'Sobre Sugestões do Backlog', exact: true })
      .focus();
    await expect(personRow.getByRole('tooltip')).toContainText('Tarefas de até 80h');
    await page.keyboard.press('Escape');
    await expect(personRow.getByRole('tooltip')).toHaveCount(0);
    await expect(boardPanel).toBeVisible();
    const screenshot = (name: string) =>
      fileURLToPath(new URL(`./screenshots/sprint-capacity/${name}-${theme}.png`, import.meta.url));
    await boardPanel.screenshot({ path: screenshot('board') });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await boardPanel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await boardPanel.getByRole('button', { name: 'Sobre Capacidade', exact: true }).focus();
    const mobileHint = await boardPanel.getByRole('tooltip').boundingBox();
    const mobilePanel = await boardPanel.boundingBox();
    expect(mobileHint!.x).toBeGreaterThanOrEqual(mobilePanel!.x);
    expect(mobileHint!.x + mobileHint!.width).toBeLessThanOrEqual(
      mobilePanel!.x + mobilePanel!.width,
    );
    await page.keyboard.press('Escape');
    await boardPanel.screenshot({ path: screenshot('board-mobile') });
    await page.setViewportSize({ width: 1440, height: 900 });
    const overview = await page.context().newPage();
    try {
      await overview.goto('/equipes');
      const section = overview.getByRole('region', {
        name: `Capacity people ${theme}`,
        exact: true,
      });
      await section.getByRole('button', { name: /^Capacidade de Capacity member/ }).click();
      const personPanel = overview.getByRole('dialog', { name: 'Capacidade', exact: true });
      const sprint = personPanel.getByRole('region', { name: board.name, exact: true });
      await sprint
        .getByRole('button', { name: `Atribuir a tarefa ${task.number}`, exact: true })
        .click();
      // Opened for one person: their ring, no table of one row (owner, 2026-12-03).
      await expect(sprint.locator('.capacity-person')).toHaveCount(0);
      await expect(sprint.locator('.occupancy-ring__balance')).toHaveText('78h livres');
      await expect(sprint.locator('.capacity-limit')).toHaveText('cabem 78h');
      await expect(boardPanel.locator('summary').filter({ hasText: marcio.name })).toContainText(
        '78h',
      );
      await expect(boardPanel.locator('.capacity-balance')).toContainText('158h');
      const changed = await overview.request.patch(`/api/v1/tasks/${task.number}`, {
        data: { estimateMinutes: 180 },
      });
      expect(changed.ok()).toBe(true);
      await expect(boardPanel.locator('.capacity-balance')).toContainText('157h');
      await expect(sprint.locator('.occupancy-ring__balance')).toHaveText('77h livres');
      // An hour worked today is part of the 3 h, not on top: the row says what is done and left.
      const logged = await overview.request.post(`/api/v1/tasks/${task.number}/time-entries`, {
        data: { userId: marcio.id, workedOn: today, durationSeconds: 3600 },
      });
      expect(logged.ok(), await logged.text()).toBe(true);
      await overview.reload();
      await section.getByRole('button', { name: /^Capacidade de Capacity member/ }).click();
      await expect(sprint.locator('.task-share__progress')).toHaveText(
        '1h feitas · 2h restantes de 3h',
      );
      // The bar is the task: a third solid, the 2 h left striped to the end, nothing empty.
      const striped = await sprint.locator('.task-share__bar').evaluate((bar) => {
        const remaining = bar.querySelector<HTMLElement>('.task-share__remaining')!;
        return remaining.getBoundingClientRect().width / bar.getBoundingClientRect().width;
      });
      expect(striped).toBeCloseTo(2 / 3, 2);
      await expect(sprint.locator('.occupancy-ring__balance')).toHaveText('77h livres');
      await personPanel.screenshot({ path: screenshot('person') });
      const data = await getJson<BoardCapacityResponse>(
        overview,
        `/api/v1/boards/${board.id}/capacity`,
      );
      expect(data.estimatedMinutes).toBe(180);
      expect(
        data.participants.find((person) => person.userId === marcio.id)!.allocatedMinutes,
      ).toBe(180);
    } finally {
      await overview.close();
    }
    await boardPanel.getByRole('button', { name: 'Fechar', exact: true }).click();
    // Do not leave a running sprint for the other theme's shared overview.
    await page.request.patch(`/api/v1/boards/${board.id}`, { data: { isSprint: false } });
  });

// Owner, 2026-12-04: "felipe isn't in the dev team but QA ... we can't use him in the team's hour
// count". "Conta na capacidade do sprint" off: he stays in the sprint, his hours leave its total,
// and he is listed under À parte with his own capacity, allocated and free hours.
test('a QA participant left out of the sprint capacity is listed apart', async ({ page }) => {
  await logIn(page, seed.userA);
  const password = 'uma-senha-longa-e2e';
  const stamp = Date.now().toString(36);
  const newPerson = (name: string, role: string) =>
    postJson<{ id: string; username: string; name: string }>(page, '/api/v1/users', {
      username: `counted-${name.toLowerCase()}-${stamp}`,
      name: `${name} ${stamp}`,
      role,
      password,
    });
  const manager = await newPerson('Manager', 'admin');
  const developer = await newPerson('Dev', 'member');
  const felipe = await newPerson('Felipe', 'member');
  await logIn(page, { ...manager, password });
  // Two weeks of 8 h days: 80 h each.
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: `Sprint QA ${stamp}`,
    memberIds: [developer.id, felipe.id],
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-13',
  });
  const participants = await page.request.put(`/api/v1/boards/${board.id}/sprint-participants`, {
    data: { userIds: [developer.id, felipe.id] },
  });
  expect(participants.ok()).toBe(true);
  await postJson(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Testar o login',
    estimateMinutes: 600,
    assigneeIds: [felipe.id],
  });

  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Capacidade', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Capacidade', exact: true });
  const balance = dialog.getByRole('region', { name: 'Capacidade do sprint', exact: true });
  const terms = balance.locator('.capacity-balance__term');
  await expect(terms.first()).toHaveText(/^160h/);
  await expect(terms.nth(1)).toHaveText(/^−10h/);
  // What is left is the bar's last part and reaches its right edge (owner, 2026-12-04).
  const bar = balance.getByRole('img', { name: /de capacidade/ });
  await expect(bar).toHaveAccessibleName(/sobram 150h$/);
  await expect(bar.locator(':scope > :last-child')).toHaveAttribute('data-part', 'free');
  const gap = await bar.evaluate((element) => {
    const innerRight =
      element.getBoundingClientRect().left + element.clientLeft + element.clientWidth;
    return innerRight - element.lastElementChild!.getBoundingClientRect().right;
  });
  expect(Math.abs(gap)).toBeLessThan(1);

  const felipeRow = dialog.locator('.capacity-person').filter({ hasText: felipe.name });
  await felipeRow.locator('summary').click();
  const counted = felipeRow.getByRole('switch', {
    name: `${felipe.name} conta na capacidade do sprint`,
  });
  await expect(counted).toBeChecked();
  await counted.uncheck();

  // The total drops by their 80 h, their 10 h are apart, and they are under À parte.
  await expect(terms.first()).toHaveText(/^80h/);
  await expect(terms.nth(1)).toHaveText(/^−0h/);
  await expect(terms.last()).toHaveText(/^=80h/);
  await expect(
    balance.getByRole('img', { name: 'Trabalho à parte: 10h, fora das horas do sprint' }),
  ).toBeVisible();
  const apart = dialog.locator('.capacity-people-list--apart .capacity-person');
  await expect(apart).toHaveCount(1);
  await expect(apart).toContainText(felipe.name);
  await expect(apart).toContainText('fora da capacidade do sprint');
  await expect(apart.locator('.capacity-person__amount')).toHaveText([/10h$/, /70h$/]);
  await expect(dialog.locator('.capacity-people-list').first()).not.toContainText(felipe.name);
});
