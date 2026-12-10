// @vitest-environment happy-dom
// The Aberto column of Todos os projetos as a switch (owner request 2026-12-10): on is open, off is
// closed; flipping it opens or closes the project at once through PATCH /projects/:id, the request
// Configurações sends, and puts it back with an error if the server refuses. People who cannot
// edit projects see the state but cannot flip it. Requests are mocked; nothing reaches the network.
import type { ProjectSummaryPage, ProjectSummaryResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../api.js';
import '../i18n/index.js';
import { projectSummariesQuery } from '../queries.js';
import { ProjectsTable } from './ProjectsTable.js';

vi.mock('../api.js', async (original) => ({
  ...(await original<typeof import('../api.js')>()),
  api: { updateProject: vi.fn(), projectSummaries: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: unknown }) => <a>{children as string}</a>,
}));

const NO_WORK = {
  taskCount: 0,
  deliveredTaskCount: 0,
  notAssignedTaskCount: 0,
  queuedTaskCount: 0,
  workingTaskCount: 0,
  estimateMinutes: 0,
  estimatedTaskCount: 0,
  workedSeconds: 0,
  remainingSeconds: 0,
};

function project(id: string, name: string, isClosed: boolean): ProjectSummaryResponse {
  return {
    id,
    name,
    clientId: 'c1',
    clientName: 'Cliente Exemplo',
    isVisibleToEveryone: true,
    isClosed,
    createdAt: '2026-01-05T12:00:00.000Z',
    startsOn: null,
    closedAt: isClosed ? '2026-06-01T12:00:00.000Z' : null,
    desiredDueOn: null,
    daysLate: null,
    activitySeconds: 0,
    activityByDay: [0, 0, 0, 0, 0, 0, 0],
    totals: NO_WORK,
  };
}

const VIEW = { filter: 'all', search: '', sort: 'activity', direction: 'desc', page: 1 } as const;
const FIRST_PAGE: ProjectSummaryPage = {
  items: [project('p1', 'Portal Alfa', false), project('p2', 'App Beta', true)],
  total: 2,
  page: 1,
  pageSize: 24,
};

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.updateProject).mockReset();
  vi.mocked(api.projectSummaries).mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(projectSummariesQuery(VIEW).queryKey, FIRST_PAGE);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** The table as Todos os projetos draws it, from the cached page. */
function List({ canEdit }: { canEdit: boolean }) {
  const page = useQuery({ ...projectSummariesQuery(VIEW), staleTime: Infinity }).data!;
  return (
    <ProjectsTable
      projects={page.items}
      shown={['isOpen', 'closedAt']}
      sort={{ sort: 'activity', direction: 'desc' }}
      onSort={() => {}}
      canEdit={canEdit}
    />
  );
}

function render(canEdit: boolean) {
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <List canEdit={canEdit} />
      </QueryClientProvider>,
    ),
  );
}

function switchOf(name: string): HTMLInputElement {
  const found = [...container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
    (input) => input.getAttribute('aria-label') === `Projeto ${name} aberto`,
  );
  if (!found) throw new Error(`no switch for ${name}`);
  return found;
}

function rowOf(name: string): HTMLTableRowElement {
  return switchOf(name).closest('tr')!;
}

/** The server's answer to the next change, held until the test gives it. */
function holdAnswer() {
  const answer = { give: (_value: unknown) => {}, refuse: (_error: unknown) => {} };
  vi.mocked(api.updateProject).mockReturnValue(
    new Promise((resolve, reject) => {
      answer.give = resolve;
      answer.refuse = reject;
    }) as never,
  );
  return answer;
}

/**
 * Lets the mutation's steps run and the lists hear of them: TanStack Query tells the components
 * on a timer, not at once.
 */
async function settle() {
  await act(async () => {
    for (let round = 0; round < 5; round++) await new Promise((done) => setTimeout(done, 0));
  });
}

test('each row has a real switch named after its project: on is open, off is closed', () => {
  render(true);

  expect(switchOf('Portal Alfa').checked).toBe(true);
  expect(switchOf('App Beta').checked).toBe(false);
  expect(switchOf('Portal Alfa').type).toBe('checkbox');
  expect(switchOf('Portal Alfa').disabled).toBe(false);
  expect(container.textContent).not.toContain('Sim');
});

test('turning a switch off closes the project at once, before the server answers', async () => {
  const answer = holdAnswer();
  const closedPage = {
    ...FIRST_PAGE,
    items: [{ ...FIRST_PAGE.items[0]!, isClosed: true }, FIRST_PAGE.items[1]!],
  };
  vi.mocked(api.projectSummaries).mockResolvedValue(closedPage);
  render(true);

  act(() => switchOf('Portal Alfa').click());
  await settle();

  expect(api.updateProject).toHaveBeenCalledWith('p1', { isClosed: true });
  expect(switchOf('Portal Alfa').checked).toBe(false);
  expect(rowOf('Portal Alfa').dataset.closed).toBe('true');
  // Configurações dates a closed project; the list shows the day at once.
  expect(rowOf('Portal Alfa').textContent).not.toContain('Sem data de entrega');

  answer.give({});
  await settle();
  expect(switchOf('Portal Alfa').checked).toBe(false);
  expect(api.projectSummaries).toHaveBeenCalled();
});

test('turning a switch on reopens a closed project', async () => {
  holdAnswer();
  render(true);

  act(() => switchOf('App Beta').click());
  await settle();

  expect(api.updateProject).toHaveBeenCalledWith('p2', { isClosed: false });
  expect(switchOf('App Beta').checked).toBe(true);
  expect(rowOf('App Beta').dataset.closed).toBeUndefined();
  expect(rowOf('App Beta').textContent).toContain('Sem data de entrega');
});

test('a refused change puts the switch back and says why, naming the project', async () => {
  const answer = holdAnswer();
  vi.mocked(api.projectSummaries).mockResolvedValue(FIRST_PAGE);
  render(true);

  act(() => switchOf('Portal Alfa').click());
  await settle();
  expect(switchOf('Portal Alfa').checked).toBe(false);

  answer.refuse(new ApiError(403, 'forbidden', 'Você não tem permissão para isso.'));
  await settle();

  expect(switchOf('Portal Alfa').checked).toBe(true);
  expect(rowOf('Portal Alfa').dataset.closed).toBeUndefined();
  const alert = container.querySelector('[role="alert"]')!;
  expect(alert.textContent).toBe(
    'Não deu para fechar o projeto Portal Alfa: Você não tem permissão para isso.',
  );
});

test('people who cannot edit projects see the state but cannot flip it', () => {
  render(false);

  const open = switchOf('Portal Alfa');
  expect(open.checked).toBe(true);
  expect(open.disabled).toBe(true);
  expect(switchOf('App Beta').checked).toBe(false);
  act(() => open.click());

  expect(api.updateProject).not.toHaveBeenCalled();
  expect(switchOf('Portal Alfa').checked).toBe(true);
});
