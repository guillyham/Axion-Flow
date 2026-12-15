// Screenshots of the whole top bar and tab strip for the side-by-side check against the Fluxo
// prototype's static renders (docs/design/2026-11-27-fluxo/renders: l-dark.html and l-board.html
// for the board, tab-dark.html and tab-light.html for a task tab), dark and light, at 1440×900, in
// e2e/screenshots/u1/. `compare-*` stacks the app (top) over the render (bottom). The renders are
// static, so menus and popovers have no open state there; those are shot from the app alone,
// against board.dc.html's markup. Every state must also pass the AA contrast check.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, postJson, postTask, seed } from './support/session.js';
import { openTeam } from './support/teams.js';

type Theme = 'dark' | 'light';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/u1/${name}.png`, import.meta.url));

const render = (name: string) =>
  new URL(`../../../docs/design/2026-11-27-fluxo/renders/${name}.html`, import.meta.url).href;

/** The prototype's render of each screen, per theme. */
const RENDERS: Record<'board' | 'task', Record<Theme, string>> = {
  board: { dark: 'l-dark', light: 'l-board' },
  task: { dark: 'tab-dark', light: 'tab-light' },
};

const TAB_TITLES = [
  '[REVISÃO] 52817 - Melhorias em Lembretes de Agendamento',
  'Análise sobre relatórios enviados pelo suporte',
  '[TESTE] 52906 - Ajuste na geração de e-mails',
];

async function setTheme(page: Page, theme: Theme): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

async function shoot(page: Page, name: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: name }).toEqual([]);
  await page.screenshot({ path: screenshot(name) });
}

/** The app's screenshot `name` over the prototype's render, in one image. */
async function compareWithRender(page: Page, name: string, renderName: string): Promise<void> {
  const prototype = await page.context().newPage();
  await prototype.goto(render(renderName));
  await prototype.screenshot({ path: screenshot(`proto-${renderName}`) });
  const app = readFileSync(screenshot(name)).toString('base64');
  const proto = readFileSync(screenshot(`proto-${renderName}`)).toString('base64');
  await prototype.setViewportSize({ width: 1440, height: 1800 });
  await prototype.setContent(
    `<body style="margin:0"><img src="data:image/png;base64,${app}" style="display:block">` +
      `<img src="data:image/png;base64,${proto}" style="display:block"></body>`,
  );
  await prototype.screenshot({ path: screenshot(`compare-${name}`) });
  await prototype.close();
}

test('the top bar, the strip tools and what they open, dark and light', async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await postJson(page, '/api/v1/teams', { name: 'Desenvolvimento' });
  const numbers: number[] = [];
  for (const title of TAB_TITLES) {
    const task = await postTask<{ number: number }>(page, {
      boardId: seed.boardId,
      title,
    });
    numbers.push(task.number);
  }
  const saved = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: numbers, onlyMyTasks: false },
  });
  expect(saved.ok()).toBe(true);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);

    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
    await shoot(page, `board-${theme}`);
    await compareWithRender(page, `board-${theme}`, RENDERS.board[theme]);

    await page.getByRole('button', { name: 'Empresa' }).click();
    await expect(page.getByRole('menu', { name: 'Empresa' })).toBeVisible();
    await shoot(page, `empresa-${theme}`);
    await page.keyboard.press('Escape');

    const search = page.getByRole('combobox', { name: 'Buscar em tudo' });
    await search.fill('boleto');
    await expect(search).toHaveAttribute('aria-expanded', 'true');
    await shoot(page, `search-${theme}`);
    await search.fill('');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^Alertas do quadro/ }).hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await shoot(page, `alerts-${theme}`);
    await page.mouse.move(700, 600);

    await page.getByRole('button', { name: 'Gráficos do sprint' }).click();
    await expect(page.getByRole('dialog', { name: 'Gráficos do sprint' })).toBeVisible();
    await shoot(page, `sprint-charts-${theme}`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Personalizar cards' }).click();
    await expect(page.getByRole('dialog', { name: 'Personalizar cards' })).toBeVisible();
    await shoot(page, `card-fields-${theme}`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Trocar de quadro' }).click();
    await expect(page.getByRole('navigation', { name: 'Quadros' })).toBeVisible();
    await shoot(page, `board-switcher-${theme}`);
    await page.keyboard.press('Escape');

    // The button for this list shows only once the tabs overflow: narrow the window for it.
    await page.setViewportSize({ width: 800, height: 900 });
    await page.getByRole('button', { name: /^Ver todas as abas abertas/ }).click();
    await expect(page.getByRole('group', { name: 'Todas as abas abertas' })).toBeVisible();
    await shoot(page, `all-tabs-${theme}`);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/tasks/${numbers[0]}`);
    await expect(page.getByRole('heading', { name: TAB_TITLES[0] })).toBeVisible();
    await shoot(page, `task-tab-${theme}`);
    await compareWithRender(page, `task-tab-${theme}`, RENDERS.task[theme]);

    await page.goto('/equipes');
    await openTeam(page.getByRole('region', { name: 'Desenvolvimento', exact: true }));
    await shoot(page, `teams-${theme}`);
  }

  await setTheme(page, 'dark');
  await context.close();
});
