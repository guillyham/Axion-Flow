// Bug, 2026-12-10 (owner): screens showed a bare "Carregando…" (Empresa › Todos os clientes said
// "Carregando clientes…", Configurações › Usuários "Carregando…" on an empty panel) until their
// data arrived. Every main screen now draws at once, its header, filters, search and column
// headings, with placeholders where the data will be (components/LoadingPlaceholder.tsx). Here
// each screen's data request is held back, and the screen must show placeholders and no
// "Carregando" text a person can see; screen readers still hear one, which this does not count.
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/loading-placeholders/${name}.png`, import.meta.url));

/** Holds every request whose path is `path` until the test ends. */
async function holdBack(page: Page, path: string) {
  const held: Route[] = [];
  await page.route(
    (url) => url.pathname === path,
    (route) => {
      held.push(route);
    },
  );
}

/** "Carregando" texts a person can see: not those only screen readers hear, nor hidden ones. */
function visibleLoadingTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      if (!/carregando/i.test(text)) continue;
      const element = node.parentElement;
      if (!element) continue;
      if (element.closest('.visually-hidden, [aria-hidden="true"], [hidden]')) continue;
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      if (getComputedStyle(element).visibility === 'hidden') continue;
      found.push(text.trim());
    }
    return found;
  });
}

type Screen = {
  name: string;
  /** Makes what the screen shows, if it needs something of its own; answers its address. */
  open: (page: Page) => Promise<{ url: string; held: string }>;
};

const SCREENS: Screen[] = [
  { name: 'quadros', open: async () => ({ url: '/boards', held: '/api/v1/boards' }) },
  {
    name: 'projetos',
    open: async () => ({ url: '/projetos', held: '/api/v1/projects/summaries' }),
  },
  {
    name: 'clientes',
    open: async () => ({ url: '/clientes', held: '/api/v1/clients/summaries' }),
  },
  { name: 'tarefas', open: async () => ({ url: '/tarefas', held: '/api/v1/tasks/table' }) },
  {
    name: 'relatorios',
    open: async () => ({ url: '/relatorios/planilhas', held: '/api/v1/reports/options' }),
  },
  { name: 'api', open: async () => ({ url: '/empresa/api', held: '/api/v1/openapi.json' }) },
  {
    name: 'projeto',
    open: async () => ({
      url: `/projetos/${seed.project.id}`,
      held: `/api/v1/projects/${seed.project.id}`,
    }),
  },
  {
    name: 'cliente',
    open: async (page) => {
      const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
        name: `Cliente Espera ${Date.now().toString(36)}`,
      });
      return { url: `/clientes/${client.id}`, held: `/api/v1/clients/${client.id}` };
    },
  },
  {
    name: 'tarefa',
    open: async (page) => {
      const task = await postTask<{ number: number }>(page, {
        boardId: seed.boardId,
        title: `Tarefa em espera ${Date.now().toString(36)}`,
      });
      return { url: `/tasks/${task.number}`, held: `/api/v1/tasks/${task.number}` };
    },
  },
  {
    name: 'pessoa',
    open: async (page) => {
      const { marcio } = await people(page);
      return { url: `/pessoas/${marcio.id}`, held: `/api/v1/users/${marcio.id}` };
    },
  },
];

for (const screen of SCREENS)
  test(`${screen.name} draws placeholders, not a bare Carregando, while its data comes`, async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    const { url, held } = await screen.open(page);
    await holdBack(page, held);

    await page.goto(url);

    await expect(page.locator('.placeholder-bar').first()).toBeVisible();
    expect(await visibleLoadingTexts(page)).toEqual([]);
    await page.screenshot({ path: screenshot(screen.name) });
  });
