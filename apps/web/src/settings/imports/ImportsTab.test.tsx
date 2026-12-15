// @vitest-environment happy-dom
// Configurações › Importar: the list of systems, Runrun.it opening in place with a back button,
// the stage switches with their prerequisites, Importar, a run's progress with Parar, and how a
// run ended. Requests are mocked.
import type { ImportRunResponse, RunrunitImportStateResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../../api.js';
import '../../i18n/index.js';
import { ImportsTab } from './ImportsTab.js';

vi.mock('../../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api.js')>()),
  api: {
    currentImport: vi.fn(),
    runrunitImportState: vi.fn(),
    startRunrunitImport: vi.fn(),
    stopImport: vi.fn(),
  },
}));

const nothingImported: RunrunitImportStateResponse = {
  imported: {
    users: 0,
    teams: 0,
    clients: 0,
    projects: 0,
    'task-types': 0,
    boards: 0,
    tasks: 0,
    'time-worked': null,
    tags: null,
    'task-details': null,
    comments: 0,
    attachments: 0,
    'description-images': null,
  },
  hasUnfinishedRun: false,
};

function aRun(change: Partial<ImportRunResponse> = {}): ImportRunResponse {
  return {
    id: 'run-1',
    source: 'runrunit',
    status: 'running',
    startedAt: '2026-12-07T13:00:00.000Z',
    finishedAt: null,
    startedBy: { id: '01ANA', name: 'Ana Admin' },
    stages: ['users', 'teams'],
    boards: null,
    currentStage: 'users',
    stageProgress: null,
    results: [],
    requests: { fetched: 3, cached: 0 },
    secondsLeft: null,
    problem: null,
    passwordsSet: null,
    ...change,
  };
}

let container: HTMLDivElement;
let root: Root;

async function show(run: ImportRunResponse | null = null, state = nothingImported) {
  vi.mocked(api.currentImport).mockResolvedValue({ run });
  vi.mocked(api.runrunitImportState).mockResolvedValue(state);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ImportsTab />
      </QueryClientProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

/** "← Importar", back to the list of systems. */
const backButton = () => container.querySelector<HTMLButtonElement>('.imports-screen__back')!;
/** A button by its text; not the back button, whose text is "Importar" too. */
const button = (name: string | RegExp) =>
  [...container.querySelectorAll<HTMLButtonElement>('button:not(.imports-screen__back)')].find(
    (b) =>
      typeof name === 'string' ? b.textContent?.trim() === name : name.test(b.textContent ?? ''),
  )!;
const switchFor = (label: string) =>
  [...container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
    (input) => input.closest('label')?.querySelector('.toggle__text')?.textContent === label,
  )!;
const field = (label: string) =>
  [...container.querySelectorAll('label')]
    .find((element) => element.textContent?.startsWith(label))!
    .querySelector('input')!;
const text = () => container.textContent ?? '';

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** On a first import every stage starts on; this switches them all off, last first (a needed one is locked). */
async function switchAllOff() {
  const labels = [
    'Imagens das descrições',
    'Anexos',
    'Comentários',
    'Descrições',
    'Tags',
    'Tempo trabalhado',
    'Tarefas',
    'Quadros e colunas',
    'Tipos de tarefa',
  ];
  for (const stage of [...labels, 'Projetos', 'Clientes', 'Equipes', 'Pessoas']) {
    if (switchFor(stage).checked) await act(async () => switchFor(stage).click());
  }
}

/** React Query hands results over on a timer: waits until `check` holds, a little at a time. */
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 100 && !check(); attempt += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
  expect(check(), 'waited too long').toBe(true);
}

async function openRunrunit() {
  await act(async () => button(/Runrun\.it/).click());
  await until(() => text().includes('App Key'));
}

test('lists the systems to import from, and Runrun.it opens in place with a back button', async () => {
  await show();

  expect(text()).toContain('Runrun.it');
  await openRunrunit();
  expect(container.querySelector('h3')?.textContent).toBe('Importar do Runrun.it');

  await act(async () => backButton().click());
  expect(container.querySelector('h3')?.textContent).toBe('Importar');
  expect(button(/Runrun\.it/)).toBeDefined();
});

test('the explanations are behind "?" buttons, out of the way until asked for', async () => {
  await show();
  await openRunrunit();
  expect(text()).not.toContain('um pedido por vez');
  expect(text()).not.toContain('não ficam salvas');

  await act(async () => button('?').click());

  expect(container.querySelector('[role="note"]')?.textContent).toContain('um pedido por vez');
  const helps = [...container.querySelectorAll('button[aria-label^="Ajuda: "]')].map((help) =>
    help.getAttribute('aria-label'),
  );
  expect(helps).toEqual(
    expect.arrayContaining([
      'Ajuda: Importar do Runrun.it',
      'Ajuda: Acesso ao Runrun.it',
      'Ajuda: Pessoas',
      'Ajuda: Quadros',
      'Ajuda: Acesso das pessoas importadas',
      'Ajuda: Buscar tudo de novo no Runrun.it',
    ]),
  );
});

test('switching Tarefas on brings what tasks need, and says so', async () => {
  await show();
  await openRunrunit();
  await switchAllOff();
  expect(switchFor('Pessoas').checked).toBe(false);

  await act(async () => switchFor('Tarefas').click());

  for (const stage of ['Pessoas', 'Clientes', 'Projetos', 'Tipos de tarefa', 'Quadros e colunas']) {
    expect(switchFor(stage).checked, stage).toBe(true);
  }
  expect(text()).toContain(
    'Ligamos também Pessoas, Clientes, Projetos, Tipos de tarefa e Quadros e colunas, que Tarefas precisa.',
  );
  expect(switchFor('Pessoas').disabled).toBe(true);
  expect(text()).toContain('Necessário para Tarefas');
});

test('what an earlier run imported is not needed again', async () => {
  await show(null, { ...nothingImported, imported: { ...nothingImported.imported, users: 40 } });
  await openRunrunit();

  expect(text()).toContain('40 já importados');
  await switchAllOff();

  await act(async () => switchFor('Equipes').click());

  expect(switchFor('Pessoas').checked).toBe(false);
  expect(switchFor('Pessoas').disabled).toBe(false);
});

test('once tasks were imported, only the stages that bring files start on', async () => {
  await show(null, { ...nothingImported, imported: { ...nothingImported.imported, tasks: 900 } });
  await openRunrunit();

  // The others would bring Runrun.it's version over what people changed here since.
  const on = [...container.querySelectorAll('.imports-stage input[role="switch"]:checked')];
  const names = on.map((input) => input.closest('label')?.querySelector('.toggle__text'));
  expect(names.map((name) => name?.textContent)).toEqual(['Anexos', 'Imagens das descrições']);
});

test('Importar sends the credentials, the chosen stages and the boards named', async () => {
  vi.mocked(api.startRunrunitImport).mockResolvedValue({ run: aRun() });
  await show();
  await openRunrunit();
  await type(field('App Key'), 'chave');
  await type(field('Token do usuário'), 'token');
  await act(async () => button('Só alguns quadros').click());
  await type(field('Quadros a importar'), 'Sprint 150..161, 576515');

  await act(async () => button('Importar').click());
  await until(() => vi.mocked(api.startRunrunitImport).mock.calls.length > 0);

  expect(api.startRunrunitImport).toHaveBeenCalledWith({
    appKey: 'chave',
    userToken: 'token',
    stages: expect.arrayContaining(['users']),
    boards: ['Sprint 150..161', '576515'],
    refresh: false,
    initialPassword: null,
  });
  expect(field('App Key').type).toBe('password');
});

test('the initial password goes with Importar, and is not kept for the next run', async () => {
  vi.mocked(api.startRunrunitImport).mockResolvedValue({ run: aRun() });
  await show();
  await openRunrunit();
  await type(field('App Key'), 'chave');
  await type(field('Token do usuário'), 'token');
  const password = field('Senha inicial das pessoas importadas');
  expect(password.type).toBe('password');
  expect(text()).toContain('13 etapas · todos os quadros');

  await type(password, 'curta');
  expect(button('Importar').disabled).toBe(true);
  expect(text()).toContain('A senha inicial precisa de pelo menos 8 caracteres.');

  await type(password, 'Bem-vindo-2026');
  expect(text()).toContain('13 etapas · todos os quadros · com senha inicial');
  await act(async () => button('Importar').click());
  await until(() => vi.mocked(api.startRunrunitImport).mock.calls.length > 0);

  expect(api.startRunrunitImport).toHaveBeenCalledWith(
    expect.objectContaining({ initialPassword: 'Bem-vindo-2026' }),
  );
  await until(() => field('Senha inicial das pessoas importadas').value === '');
});

test('without Pessoas there is no initial password to give', async () => {
  vi.mocked(api.startRunrunitImport).mockResolvedValue({ run: aRun() });
  await show();
  await openRunrunit();
  await type(field('App Key'), 'chave');
  await type(field('Token do usuário'), 'token');
  await type(field('Senha inicial das pessoas importadas'), 'Bem-vindo-2026');
  await switchAllOff();
  await act(async () => switchFor('Clientes').click());

  expect(field('Senha inicial das pessoas importadas').closest('fieldset')?.disabled).toBe(true);
  expect(text()).toContain('Ligue Pessoas em O que importar para dar uma senha inicial.');
  await act(async () => button('Importar').click());
  await until(() => vi.mocked(api.startRunrunitImport).mock.calls.length > 0);

  expect(api.startRunrunitImport).toHaveBeenCalledWith(
    expect.objectContaining({ stages: ['clients'], initialPassword: null }),
  );
});

test('a refusal of the credentials is said plainly', async () => {
  vi.mocked(api.startRunrunitImport).mockRejectedValue(
    new ApiError(422, 'import_source_refused', 'recusado', { reason: 'wrong_credentials' }),
  );
  await show();
  await openRunrunit();
  await type(field('App Key'), 'chave-errada');
  await type(field('Token do usuário'), 'token');

  await act(async () => button('Importar').click());
  await until(() => container.querySelector('[role="alert"]') !== null);

  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'O Runrun.it recusou o App Key ou o Token do usuário. Confira os dois e tente de novo.',
  );
});

test('a run going shows its stage, the tasks done, the requests and the time left; Parar stops it', async () => {
  vi.mocked(api.stopImport).mockResolvedValue({ run: aRun({ status: 'stopping' }) });
  await show(
    aRun({
      stages: ['tasks', 'task-details', 'comments'],
      currentStage: 'task-details',
      stageProgress: { done: 120, total: 800 },
      requests: { fetched: 245, cached: 30 },
      secondsLeft: 900,
      results: [
        { stage: 'tasks', created: 800, updated: 0, unchanged: 0, skipped: 2, isDone: true },
        {
          stage: 'task-details',
          created: 0,
          updated: 120,
          unchanged: 0,
          skipped: 0,
          isDone: false,
        },
      ],
    }),
  );
  await openRunrunit();

  expect(text()).toContain('Importando do Runrun.it');
  expect(text()).toContain('Agora: Descrições');
  expect(text()).toContain('120 de 800 tarefas');
  expect(text()).toContain('Pedidos ao Runrun.it: 245');
  expect(text()).toContain('15 minutos');
  expect(button('Importar').disabled).toBe(true);

  await act(async () => button('Parar').click());
  await until(() => vi.mocked(api.stopImport).mock.calls.length > 0);
});

test('a 429 says that importing again continues where it stopped', async () => {
  await show(
    aRun({
      status: 'failed',
      finishedAt: '2026-12-07T13:05:00.000Z',
      problem: { code: 'rate_limited', detail: null },
    }),
  );
  await openRunrunit();

  expect(text()).toContain('A importação parou');
  expect(text()).toContain('clique em Importar de novo para continuar de onde parou');
  await type(field('App Key'), 'chave');
  await type(field('Token do usuário'), 'token');
  expect(button('Importar').disabled).toBe(false);
});

test('a finished run shows a summary of every stage', async () => {
  await show(
    aRun({
      status: 'finished',
      finishedAt: '2026-12-07T13:05:00.000Z',
      currentStage: null,
      results: [
        { stage: 'users', created: 12, updated: 1, unchanged: 0, skipped: 0, isDone: true },
        { stage: 'teams', created: 3, updated: 0, unchanged: 0, skipped: 1, isDone: true },
      ],
    }),
  );
  await openRunrunit();

  expect(text()).toContain('Importação concluída');
  expect(container.querySelector('.imports-run')?.textContent).not.toContain('senha inicial');
  const rows = [...container.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
  );
  expect(rows).toEqual([
    ['Pessoas', '12', '1', '0', '0'],
    ['Equipes', '3', '0', '0', '1'],
  ]);
});

test('a run that gave the initial password says to how many people', async () => {
  await show(
    aRun({
      status: 'finished',
      finishedAt: '2026-12-07T13:05:00.000Z',
      currentStage: null,
      passwordsSet: 12,
    }),
  );
  await openRunrunit();

  expect(text()).toContain(
    '12 pessoas receberam a senha inicial e vão trocá-la no primeiro acesso.',
  );
});
