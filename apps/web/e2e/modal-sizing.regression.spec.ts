// Every modal fits its content (owner report, 2026-12-03): the board's Automações modal had a fixed,
// near-full-screen height, so its short "Tarefas seguintes" panel sat on top of a large empty area
// with "Descartar" / "Salvar regras" floating far from the dialog's edge. A modal grows with what
// it shows, up to the screen's height minus the margins, and then scrolls inside.
//
// The walk opens each modal people reach from the board, Quadros, Projetos, the account menu and
// Configurações, in dark and light at 1440×900 (phones are out of scope, owner 2026-12-03), and checks:
// (Configurações, Meu perfil and Configurações do quadro are the exceptions to fitting: each keeps
// one size for every section or tab, so switching never resizes it; owner, 2026-12-03.)
// - no large empty band under the last thing the dialog shows;
// - the dialog stays inside the window, without sideways scrolling;
// - in light mode its edge and its shadow are visible (light-mode surfaces rule, 2026-11-29).
// Screenshots go to e2e/screenshots/modal-sizing/ for the side-by-side check.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { postJson, logIn, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { setTheme } from './support/prototype-task.js';

type Theme = 'dark' | 'light';
type Board = { id: string; name: string; stages: { id: string; name: string }[] };

/** The largest empty band a modal may leave under its last control: its own padding, roughly. */
const MOST_EMPTY_SPACE_PX = 64;

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/modal-sizing/${name}.png`, import.meta.url));

interface ModalMeasure {
  emptyBelowContent: number;
  insideWindow: boolean;
  scrollsSideways: boolean;
  hasEdge: boolean;
  hasShadow: boolean;
}

/**
 * How the top-most open dialog sits on the page. "Content" is every visible leaf (text, control,
 * icon); a leaf inside a scrolling box counts only up to where that box shows it, so a long list
 * that scrolls inside reads as full, never as empty.
 */
async function measure(dialog: Locator): Promise<ModalMeasure> {
  return dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const isLeaf = (node: Element): boolean => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'svg', 'IMG', 'CANVAS'].includes(node.tagName)
      ) {
        return true;
      }
      const hasOwnText = [...node.childNodes].some(
        (child) => child.nodeType === Node.TEXT_NODE && child.textContent!.trim() !== '',
      );
      return hasOwnText || node.children.length === 0;
    };
    const visibleBottom = (node: Element): number => {
      let bottom = node.getBoundingClientRect().bottom;
      for (
        let parent = node.parentElement;
        parent && parent !== element;
        parent = parent.parentElement
      ) {
        const overflow = getComputedStyle(parent).overflowY;
        if (overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden') {
          bottom = Math.min(bottom, parent.getBoundingClientRect().bottom);
        }
      }
      return bottom;
    };
    let contentBottom = box.top;
    for (const node of element.querySelectorAll('*')) {
      if (!isLeaf(node) || (node.closest('svg') !== node && node.closest('svg'))) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (getComputedStyle(node).visibility === 'hidden') continue;
      contentBottom = Math.max(contentBottom, visibleBottom(node));
    }
    const nested = element.querySelector('dialog[open]');
    return {
      emptyBelowContent: nested ? 0 : Math.round(box.bottom - contentBottom),
      insideWindow:
        box.top >= -1 &&
        box.left >= -1 &&
        box.bottom <= window.innerHeight + 1 &&
        box.right <= window.innerWidth + 1,
      scrollsSideways: element.scrollWidth > element.clientWidth + 1,
      hasEdge: Number.parseFloat(style.borderTopWidth) > 0,
      hasShadow: style.boxShadow !== 'none',
    };
  });
}

/** The modal on top: native modal dialogs stack, the last opened is the one people see. */
function topDialog(page: Page): Locator {
  return page.locator('dialog[open]').last();
}

async function check(
  page: Page,
  name: string,
  theme: Theme,
  { fitsContent = true } = {},
): Promise<void> {
  const dialog = topDialog(page);
  await expect(dialog).toBeVisible();
  // Let fonts, queries and the open animation settle before measuring.
  await page.waitForTimeout(300);
  await page.screenshot({ path: screenshot(`${name}-${theme}`) });
  const look = await measure(dialog);
  const where = `${name} (${theme})`;
  if (fitsContent) {
    expect
      .soft(look.emptyBelowContent, `empty space under ${where}`)
      .toBeLessThanOrEqual(MOST_EMPTY_SPACE_PX);
  }
  expect.soft(look.insideWindow, `${where} inside the window`).toBe(true);
  expect.soft(look.scrollsSideways, `${where} scrolls sideways`).toBe(false);
  if (theme === 'light') {
    expect.soft(look.hasEdge, `${where} edge`).toBe(true);
    expect.soft(look.hasShadow, `${where} shadow`).toBe(true);
  }
}

let board: Board;
let sprint: Board;
let taskNumber: number;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const stamp = Date.now();
  board = await postJson<Board>(page, '/api/v1/boards', { name: `Modais e2e ${stamp}` });
  // A column of the board's own for Editar and Apagar coluna, so the Backlog stays for the rest.
  await postJson(page, `/api/v1/boards/${board.id}/stages`, { name: 'Fazendo' });
  sprint = await postJson<Board>(page, '/api/v1/boards', {
    name: `Sprint modais ${stamp}`,
    isSprint: true,
    sprintStartsOn: '2026-11-30',
    sprintEndsOn: '2026-12-11',
  });
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Tarefa para os modais',
  });
  taskNumber = task.number;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

/**
 * Each modal, opened the way people open it, from a fresh page at the given size. `fitsContent:
 * false` marks a tab of a fixed-frame modal (Configurações do quadro): its size is checked by the
 * "keeps one size" test below instead.
 */
const MODALS: { name: string; open: (page: Page) => Promise<void>; fitsContent?: boolean }[] = [
  {
    name: 'automations-followups',
    fitsContent: false,
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: 'Configurações do quadro' }).click();
      await expect(page.getByText('Tarefas seguintes por tipo')).toBeVisible();
    },
  },
  {
    name: 'automations-columns',
    fitsContent: false,
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: 'Configurações do quadro' }).click();
      await page.getByRole('tab', { name: 'Regras de colunas' }).click();
    },
  },
  {
    name: 'automations-copy',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: 'Configurações do quadro' }).click();
      await page.getByRole('button', { name: 'Copiar de outro quadro…' }).click();
      await expect(
        page.getByRole('dialog', { name: 'Copiar regras de outro quadro' }),
      ).toBeVisible();
    },
  },
  {
    name: 'new-task',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page
        .getByRole('banner')
        .getByRole('button', { name: 'Nova tarefa', exact: true })
        .click();
      await expect(page.getByRole('dialog', { name: 'Nova tarefa' })).toBeVisible();
    },
  },
  {
    name: 'clone-task',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: `Ações da tarefa ${taskNumber}` }).click();
      await page.getByRole('menuitem', { name: 'Clonar' }).click();
    },
  },
  {
    name: 'delete-task',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: `Ações da tarefa ${taskNumber}` }).click();
      await page.getByRole('menuitem', { name: /^Apagar/ }).click();
    },
  },
  {
    name: 'edit-column',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: 'Opções da coluna Fazendo' }).click();
      await page.getByRole('menuitem', { name: 'Editar coluna' }).click();
    },
  },
  {
    name: 'delete-column',
    open: async (page) => {
      await page.goto(`/boards/${board.id}`);
      await page.getByRole('button', { name: 'Opções da coluna Fazendo' }).click();
      await page.getByRole('menuitem', { name: 'Apagar coluna' }).click();
    },
  },
  {
    name: 'sprint-charts',
    open: async (page) => {
      await page.goto(`/boards/${sprint.id}`);
      await page.getByRole('button', { name: 'Gráficos do sprint', exact: true }).click();
    },
  },
  {
    name: 'new-board',
    open: async (page) => {
      await page.goto('/boards');
      await page.getByRole('button', { name: 'Novo quadro' }).click();
    },
  },
  {
    name: 'new-board-who-sees',
    open: async (page) => {
      await page.goto('/boards');
      await page.getByRole('button', { name: 'Novo quadro' }).click();
      const form = page.getByRole('dialog', { name: 'Novo quadro' });
      await form.getByLabel('Nome').fill('Medida');
      await form.getByRole('button', { name: 'Continuar' }).click();
      await expect(form.getByRole('region', { name: 'Equipes' })).toBeVisible();
    },
  },
  {
    name: 'delete-board',
    open: async (page) => {
      await page.goto('/boards');
      // A board with tasks cannot be deleted; the sprint has none.
      await page.getByRole('button', { name: `Opções do quadro ${sprint.name}` }).click();
      await page.getByRole('menuitem', { name: /^Apagar/ }).click();
    },
  },
  {
    name: 'eu-adjust',
    open: async (page) => {
      await page.goto('/eu');
      await page.getByRole('tab', { name: 'Tempo' }).click();
      await page.getByRole('button', { name: 'Ajustar este dia' }).first().click();
    },
  },
  {
    name: 'new-project',
    open: async (page) => {
      await page.goto('/projetos');
      await page.getByRole('button', { name: 'Novo projeto' }).click();
    },
  },
  {
    name: 'report-problem',
    open: async (page) => {
      await page.goto('/boards');
      await page.getByRole('button', { name: 'Menu da sua conta' }).click();
      await page.getByRole('menuitem', { name: 'Reportar problema' }).click();
    },
  },
  {
    name: 'shortcuts',
    open: async (page) => {
      await page.goto('/boards');
      await page
        .getByRole('banner')
        .getByRole('button', { name: 'Abrir atalhos de teclado', exact: true })
        .click();
    },
  },
];

for (const theme of ['dark', 'light'] as const) {
  for (const modal of MODALS) {
    test(`${modal.name} fits its content (${theme})`, async ({ page }) => {
      await logIn(page, seed.userA);
      await setTheme(page, theme);
      await modal.open(page);
      await check(page, modal.name, theme, { fitsContent: modal.fitsContent ?? true });
    });
  }

  test(`Configurações keeps one size on every section (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    await page.goto('/boards');
    const panel = await openCompanySettings(page);
    const sections = panel.getByRole('navigation').getByRole('tab');
    const count = await sections.count();
    const sizes = new Set<string>();
    for (let index = 0; index < count; index++) {
      const section = sections.nth(index);
      const label = (await section.innerText()).trim().toLowerCase().replace(/\W+/g, '-');
      await section.click();
      await check(page, `settings-${label}`, theme, { fitsContent: false });
      const box = (await topDialog(page).boundingBox())!;
      sizes.add(`${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    expect([...sizes]).toHaveLength(1);
  });

  test(`Meu perfil keeps one size on every section (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    await page.goto('/boards');
    await page.getByRole('button', { name: 'Menu da sua conta' }).click();
    await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
    const sections = topDialog(page).getByRole('tab');
    await expect(sections).toHaveCount(4);
    const sizes = new Set<string>();
    for (let index = 0; index < 4; index++) {
      const section = sections.nth(index);
      const label = (await section.innerText()).trim().toLowerCase().replace(/\W+/g, '-');
      await section.click();
      await check(page, `my-profile-${label}`, theme, { fitsContent: false });
      const box = (await topDialog(page).boundingBox())!;
      sizes.add(`${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    expect([...sizes]).toHaveLength(1);
  });

  test(`Configurações do quadro keeps one size on both tabs (${theme})`, async ({ page }) => {
    await logIn(page, seed.userA);
    await setTheme(page, theme);
    const dialog = await openBoardSettings(page);
    const tabs = dialog.getByRole('tablist').getByRole('tab');
    await expect(tabs).toHaveText(['Geral', 'Automações']);
    const sizes = new Set<string>();
    for (const [tab, label] of [
      ['Geral', 'general'],
      ['Automações', 'automations'],
    ]) {
      await dialog.getByRole('tab', { name: tab }).click();
      await check(page, `board-settings-${label}`, theme, { fitsContent: false });
      const box = (await dialog.boundingBox())!;
      sizes.add(`${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    expect([...sizes]).toHaveLength(1);
  });
}

// At a small window the frame shrinks to fit: the title, the tabs and Salvar stay in view while
// Geral's body scrolls between them.
test('Configurações do quadro fits a small window, its body scrolling between header and Salvar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 520 });
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  const dialog = await openBoardSettings(page);

  await check(page, 'board-settings-small-window', 'dark', { fitsContent: false });
  await expect(dialog.getByRole('heading', { name: 'Configurações do quadro' })).toBeInViewport();
  await expect(dialog.getByRole('tab', { name: 'Geral' })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Salvar', exact: true })).toBeInViewport();
  const people = dialog.getByRole('region', { name: 'Pessoas no quadro' });
  await people.scrollIntoViewIfNeeded();
  await expect(people).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Salvar', exact: true })).toBeInViewport();
  await expect(dialog.getByRole('heading', { name: 'Configurações do quadro' })).toBeInViewport();
});

/** ⋯ › Configurações on the sprint's card, on Geral. */
async function openBoardSettings(page: Page): Promise<Locator> {
  await page.goto('/boards');
  await page.getByRole('button', { name: `Opções do quadro ${sprint.name}` }).click();
  await page.getByRole('menuitem', { name: 'Configurações' }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurações do quadro' });
  await expect(dialog.getByRole('tab', { name: 'Geral' })).toHaveAttribute('aria-selected', 'true');
  return dialog;
}
