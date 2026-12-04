// Quadros' board cards: "Novo quadro" in two steps (owner choice B3, 2026-12-03: the board, then
// who sees it); the card's ⋯ for the board's admins with Bloquear / Desbloquear (a lock on the
// card, and the API refusing new tasks), Configurações (one modal: Geral renames the board, sets
// its sprint and, under Acesso, its teams and people, where taking someone off hides the board
// from them) and
// Apagar (disabled with its reason while the board has tasks). A member sees neither. Screenshots
// of Quadros and its dialogs, dark and light at 1440×900, in e2e/screenshots/board-list/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { addChip, chip, chipGroup } from './support/chips.js';
import { lowContrast } from './support/contrast.js';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

type Board = { id: string; name: string; stages: { id: string }[] };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-list/${name}.png`, import.meta.url));

async function patchJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.patch(path, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()}`).toBe(true);
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

async function openQuadros(page: Page, user = seed.userA): Promise<void> {
  await logIn(page, user);
  await page.goto('/boards');
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
}

function card(page: Page, name: string): Locator {
  return page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
}

async function openMenu(page: Page, name: string): Promise<Locator> {
  await card(page, name)
    .getByRole('button', { name: `Opções do quadro ${name}` })
    .click();
  return page.getByRole('menu', { name: `Opções do quadro ${name}` });
}

/**
 * Geral's Nome field. The Automações tab stays mounted while hidden (BoardSettingsDialog.tsx), and
 * its rule builders have their own "Nome da regra", so only the visible textbox named Nome is it.
 */
function boardNameField(dialog: Locator): Locator {
  return dialog.getByRole('textbox', { name: 'Nome', exact: true });
}

/** The card's ⋯ › Configurações: the board's settings modal, on Geral. */
async function openSettings(page: Page, name: string): Promise<Locator> {
  const menu = await openMenu(page, name);
  await menu.getByRole('menuitem', { name: 'Configurações' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog.getByRole('tab', { name: 'Geral' })).toHaveAttribute('aria-selected', 'true');
  return dialog;
}

/** A board made through the API by Ana, with Márcio on it. */
async function boardWithMarcio(page: Page, name: string): Promise<Board> {
  const { marcio } = await people(page);
  return postJson<Board>(page, '/api/v1/boards', { name, memberIds: [marcio.id] });
}

test('Novo quadro asks for the board, then who sees it, and creates it with the people chosen', async ({
  page,
  browser,
}) => {
  await openQuadros(page);

  await page.getByRole('button', { name: 'Novo quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo quadro' });
  const steps = dialog.getByRole('list', { name: 'Etapas do novo quadro' });
  await expect(steps.getByRole('listitem').filter({ hasText: 'Quadro' })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await expect(dialog.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  await dialog.getByLabel('Nome').fill('Quadro novo e2e');
  await dialog.getByRole('button', { name: 'Continuar' }).click();

  await expect(steps.getByRole('listitem').filter({ hasText: 'Quem vê' })).toHaveAttribute(
    'aria-current',
    'step',
  );
  const people = chipGroup(dialog, 'Pessoas');
  await expect(people).toContainText('Só você, por enquanto.');
  await addChip(people, 'Adicionar pessoa', 'Márcio Membro');
  await dialog.getByRole('button', { name: 'Criar quadro' }).click();

  await expect(dialog).toBeHidden();
  await expect(card(page, 'Quadro novo e2e')).toBeVisible();
  const marcioPage = await browser.newPage();
  await openQuadros(marcioPage, seed.userB);
  await expect(card(marcioPage, 'Quadro novo e2e')).toBeVisible();
  await marcioPage.close();
});

test('Bloquear puts a lock on the card and the board refuses new tasks', async ({ page }) => {
  await openQuadros(page);
  const board = await boardWithMarcio(page, 'Trancado e2e');
  await page.reload();

  const menu = await openMenu(page, 'Trancado e2e');
  await menu.getByRole('menuitem', { name: 'Bloquear' }).click();

  await expect(card(page, 'Trancado e2e')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Mostrar bloqueados' }).check();
  await expect(card(page, 'Trancado e2e').getByRole('img', { name: 'Bloqueado' })).toBeVisible();
  const refused = await page.request.post('/api/v1/tasks', {
    data: { boardId: board.id, projectId: seed.project.id, title: 'Não entra' },
  });
  expect(refused.status()).toBe(422);
  expect((await refused.json()).error.code).toBe('board_locked');

  const again = await openMenu(page, 'Trancado e2e');
  await again.getByRole('menuitem', { name: 'Desbloquear' }).click();
  await expect(card(page, 'Trancado e2e').getByRole('img', { name: 'Bloqueado' })).toBeHidden();
});

test('Apagar is disabled while the board has tasks, and deletes an empty one', async ({ page }) => {
  await openQuadros(page);
  const busy = await boardWithMarcio(page, 'Ocupado e2e');
  await postTask(page, { boardId: busy.id, title: 'Fica aqui' });
  await boardWithMarcio(page, 'Vazio e2e');
  await page.reload();

  const busyMenu = await openMenu(page, 'Ocupado e2e');
  const blocked = busyMenu.getByRole('menuitem', { name: /Apagar/ });
  await expect(blocked).toBeDisabled();
  await expect(blocked).toContainText('Mova ou apague as tarefas antes');
  await page.keyboard.press('Escape');

  const emptyMenu = await openMenu(page, 'Vazio e2e');
  await emptyMenu.getByRole('menuitem', { name: 'Apagar' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Apagar o quadro Vazio e2e?' });
  await confirm.getByRole('button', { name: 'Apagar quadro' }).click();

  await expect(confirm).toBeHidden();
  await expect(card(page, 'Vazio e2e')).toHaveCount(0);
});

test('Novo quadro keeps what was typed when going back from the second step', async ({ page }) => {
  await openQuadros(page);

  await page.getByRole('button', { name: 'Novo quadro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo quadro' });
  await dialog.getByLabel('Nome').fill('Ida e volta e2e');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await addChip(chipGroup(dialog, 'Pessoas'), 'Adicionar pessoa', 'Márcio Membro');
  await dialog.getByRole('button', { name: 'Voltar' }).click();

  await expect(dialog.getByLabel('Nome')).toHaveValue('Ida e volta e2e');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await expect(chip(chipGroup(dialog, 'Pessoas'), 'Márcio Membro')).toBeVisible();
});

test('the ⋯ menu offers Bloquear, Configurações and Apagar, and no separate Acesso or Datas', async ({
  page,
}) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Menu e2e');
  await page.reload();

  const menu = await openMenu(page, 'Menu e2e');

  await expect(menu.getByRole('menuitem')).toHaveText(['Bloquear', 'Configurações', /^Apagar/]);
});

test('Configurações › Geral renames the board', async ({ page }) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Nome antigo e2e');
  await page.reload();

  const dialog = await openSettings(page, 'Nome antigo e2e');
  await boardNameField(dialog).fill('Nome novo e2e');
  await dialog.getByRole('button', { name: 'Salvar' }).click();

  await expect(dialog.getByRole('status')).toHaveText('Salvo.');
  await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(card(page, 'Nome novo e2e')).toBeVisible();
  await expect(card(page, 'Nome antigo e2e')).toHaveCount(0);
});

test('the sprint box is one row: the switch with its "?", then Início and Fim', async ({
  page,
}) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Linha do sprint e2e');
  await page.reload();

  const dialog = await openSettings(page, 'Linha do sprint e2e');
  const sprint = dialog.getByRole('switch', { name: 'Este quadro é um sprint', exact: true });
  await sprint.check();
  // What a sprint needs is behind the "?", not a line of text under the switch.
  await expect(dialog.getByText('Informe o início e o fim para ativar o sprint.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Ajuda: Sprint' }).click();
  await expect(dialog.getByRole('note', { name: 'Ajuda: Sprint' })).toHaveText(
    'Informe o início e o fim para ativar o sprint.',
  );
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('note')).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // Início and Fim sit beside the switch, their boxes level with it.
  const middle = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.y + box.height / 2;
  };
  const switchBox = (await sprint.boundingBox())!;
  const startsOn = dialog.getByLabel('Início', { exact: true });
  const endsOn = dialog.getByLabel('Fim', { exact: true });
  expect(Math.abs((await middle(startsOn)) - (await middle(sprint)))).toBeLessThan(8);
  expect(Math.abs((await middle(endsOn)) - (await middle(sprint)))).toBeLessThan(8);
  expect((await startsOn.boundingBox())!.x).toBeGreaterThan(switchBox.x + switchBox.width);
  await page.screenshot({ path: screenshot('sprint-row') });
});

test('closing Configurações with an unsaved name asks first', async ({ page }) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Sem salvar e2e');
  await page.reload();

  const dialog = await openSettings(page, 'Sem salvar e2e');
  await boardNameField(dialog).fill('Quase e2e');
  await page.keyboard.press('Escape');

  const ask = page.getByRole('alertdialog', { name: 'Descartar as alterações?' });
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'Sem salvar e2e')).toBeVisible();
});

test('Configurações › Geral lists the board people under Acesso; taking someone off hides the board from them', async ({
  page,
  browser,
}) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Acesso e2e');
  await page.reload();

  const dialog = await openSettings(page, 'Acesso e2e');
  await expect(dialog.getByRole('tablist').getByRole('tab')).toHaveText(['Geral', 'Automações']);
  await expect(dialog.getByRole('region', { name: 'Acesso' })).toBeVisible();
  const people = chipGroup(dialog, 'Pessoas no quadro');
  const ana = chip(people, 'Ana Admin');
  await expect(ana).toContainText('Administrador');
  await expect(ana.getByRole('button', { name: 'Tirar Ana Admin do quadro' })).toBeDisabled();

  await people.getByRole('button', { name: 'Tirar Márcio Membro do quadro' }).click();
  await expect(chip(people, 'Márcio Membro')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fechar' }).click();

  const marcioPage = await browser.newPage();
  await openQuadros(marcioPage, seed.userB);
  await expect(card(marcioPage, 'Acesso e2e')).toHaveCount(0);
  await marcioPage.close();
});

// Regression (2026-12-03): the list under "+ Equipe" hung inside the modal's scrolling body, which
// cut it off at the modal's bottom edge.
test('the + Equipe list in Configurações › Geral › Acesso shows whole, not cut off by the modal', async ({
  page,
}) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Lista inteira e2e');
  const teamName = `Lista inteira equipe e2e ${Date.now()}`;
  await postJson(page, '/api/v1/teams', { name: teamName });
  await page.reload();

  const dialog = await openSettings(page, 'Lista inteira e2e');
  await dialog.getByRole('button', { name: 'Adicionar equipe' }).click();

  const option = dialog.getByRole('option', { name: teamName });
  await expect(option).toBeInViewport({ ratio: 1 });
  await option.click();
  await expect(chip(chipGroup(dialog, 'Equipes'), teamName)).toBeVisible();
});

test('a member of a board sees no ⋯ on its card and no Novo quadro', async ({ page }) => {
  await openQuadros(page);
  await boardWithMarcio(page, 'Só ver e2e');

  await openQuadros(page, seed.userB);

  await expect(card(page, 'Só ver e2e')).toBeVisible();
  await expect(card(page, 'Só ver e2e').getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Novo quadro' })).toHaveCount(0);
});

test('Quadros, its menu, Configurações and Novo quadro, dark and light, for the prototype comparison', async ({
  page,
}) => {
  await openQuadros(page);
  const name = 'Vitrine e2e';
  await boardWithMarcio(page, name);
  const locked = await boardWithMarcio(page, 'Arquivo morto e2e com um nome bem comprido');
  // A team to offer under "+ Equipe" (the seeded company has none).
  await postJson(page, '/api/v1/teams', { name: `Vitrine equipe e2e ${Date.now()}` });
  await patchJson(page, `/api/v1/boards/${locked.id}`, { isLocked: true });

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await openMenu(page, name);
    await expect.poll(() => lowContrast(page), { message: `menu-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`menu-${theme}`) });

    await page.getByRole('menuitem', { name: 'Configurações' }).click();
    const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
    await expect(boardNameField(dialog)).toHaveValue(name);
    await expect.poll(() => lowContrast(page), { message: `general-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`settings-general-${theme}`) });
    await chipGroup(dialog, 'Pessoas no quadro').scrollIntoViewIfNeeded();
    await expect(chip(chipGroup(dialog, 'Pessoas no quadro'), 'Ana Admin')).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `access-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`settings-access-${theme}`) });
    await dialog.getByRole('button', { name: 'Adicionar equipe' }).click();
    await page.screenshot({ path: screenshot(`settings-access-add-team-${theme}`) });
    await page.keyboard.press('Escape');
    await dialog.getByRole('tab', { name: 'Automações' }).click();
    await page.screenshot({ path: screenshot(`settings-automations-${theme}`) });
    await dialog.getByRole('button', { name: 'Fechar' }).click();

    await page.getByRole('button', { name: 'Novo quadro' }).click();
    const form = page.getByRole('dialog', { name: 'Novo quadro' });
    await page.screenshot({ path: screenshot(`new-step1-${theme}`) });
    await form.getByLabel('Nome').fill('Sprint 162');
    await form.getByRole('button', { name: 'Continuar' }).click();
    await addChip(chipGroup(form, 'Pessoas'), 'Adicionar pessoa', 'Márcio Membro');
    await expect.poll(() => lowContrast(page), { message: `new-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`new-step2-${theme}`) });
    await form.getByRole('button', { name: 'Adicionar equipe' }).click();
    await page.screenshot({ path: screenshot(`new-step2-add-team-${theme}`) });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});
