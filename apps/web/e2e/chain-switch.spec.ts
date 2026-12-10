// Tarefas encadeadas on or off, per task (owner, 2026-12-10: "add a toggle right there to enable or
// disable the generation of the nested tasks in 1 command, default is on, when off = doesn't create
// the chain tasks"). The switch ends the panel's heading. Off, the steps stay greyed out under a
// line saying so, delivering the task asks nothing, and the Registro says who turned it off; on
// again, the steps are as they were. Runs on the isolated e2e server and its throwaway database.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { setTheme } from './support/prototype-task.js';
import { getJson, logIn, postTask, seed, typeId } from './support/session.js';

type Task = {
  number: number;
  stageId: string;
  chain: { isEnabled: boolean; followups: { typeName: string; task: unknown }[] };
};
type LogEntry = { type: string; data: Record<string, unknown> };

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

async function chainedTask(page: Page, title: string): Promise<Task> {
  const [review, testing] = await Promise.all([typeId(page, 'Revisão'), typeId(page, 'Teste')]);
  return postTask<Task>(page, {
    boardId: seed.boardId,
    title,
    followups: [{ typeId: review }, { typeId: testing }],
  });
}

const chainSwitch = (chain: Locator) =>
  chain.getByRole('switch', { name: 'Tarefas encadeadas ligadas' });

test('off, delivering asks nothing and the Registro says who; on again, the steps are back', async ({
  page,
}) => {
  const main = await chainedTask(page, 'Entrega sem as seguintes');
  await page.goto(`/tasks/${main.number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const chain = screen.getByRole('region', { name: 'Tarefas encadeadas' });
  await expect(chainSwitch(chain)).toBeChecked();
  await screenshots(page, chain, 'on');

  await chainSwitch(chain).click();
  await expect(chainSwitch(chain)).not.toBeChecked();
  await expect(chain).toContainText(
    'Desligadas: entregar esta tarefa não oferece nem cria as seguintes.',
  );
  // The steps stay in view but out of reach: Criar, the menus and the people cannot be used.
  await expect(chain.locator('.chain__content')).toHaveAttribute('inert', '');
  await screenshots(page, chain, 'off');

  await screen.getByRole('button', { name: 'Entregar', exact: true }).click();
  await expect
    .poll(async () => (await getJson<Task>(page, `/api/v1/tasks/${main.number}`)).stageId)
    .not.toBe(main.stageId);
  await expect(page.getByRole('alertdialog', { name: /^Criar a próxima tarefa/ })).toHaveCount(0);
  const log = await getJson<{ items: LogEntry[] }>(page, `/api/v1/tasks/${main.number}/log`);
  expect(log.items.filter((entry) => entry.type === 'task.chain_enabled_set')).toHaveLength(1);
  await screen.getByRole('tab', { name: 'Registro' }).click();
  const registro = screen.getByRole('tabpanel', { name: 'Registro' });
  await expect(registro.getByText(/desligou as tarefas encadeadas/)).toBeVisible();

  await chainSwitch(chain).click();
  await expect(chainSwitch(chain)).toBeChecked();
  await expect(chain.locator('.chain__hint')).toHaveText('oferecidas ao entregar');
  const back = await getJson<Task>(page, `/api/v1/tasks/${main.number}`);
  expect(back.chain).toMatchObject({
    isEnabled: true,
    followups: [
      { typeName: 'Revisão', task: null },
      { typeName: 'Teste', task: null },
    ],
  });
  await expect(
    chain.getByRole('button', { name: 'Criar a tarefa seguinte Revisão' }),
  ).toBeVisible();
});

/** The panel in both themes, for the side-by-side check (kept out of git). */
async function screenshots(page: Page, chain: Locator, state: string) {
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await chain.screenshot({
      path: fileURLToPath(
        new URL(`./screenshots/chain-switch-${state}-${theme}.png`, import.meta.url),
      ),
    });
  }
  await setTheme(page, 'dark');
  await page.reload();
}
