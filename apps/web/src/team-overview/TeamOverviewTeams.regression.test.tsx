// @vitest-environment happy-dom
// Bug, 2026-12-09: Equipes showed only its heading and "Carregando…" until every person's tasks
// and capacity had been counted, which takes seconds in a large company. The teams and their
// people now draw as soon as they arrive, with placeholders where the slower parts still come.
import type {
  OverviewPersonTasksResponse,
  TeamOverviewCapacityResponse,
  TeamOverviewPeopleResponse,
  TeamOverviewTasksResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { rememberTeamOpen } from './openTeams.js';
import { TeamOverviewTeams } from './TeamOverviewTeams.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../components/usePhotoUrl.js', () => ({ usePhotoUrl: () => null }));

const answers = vi.hoisted(() => ({
  people: undefined as unknown as Promise<TeamOverviewPeopleResponse>,
  capacity: undefined as unknown as Promise<TeamOverviewCapacityResponse>,
  tasks: undefined as unknown as Promise<TeamOverviewTasksResponse>,
}));
vi.mock('../api.js', () => ({
  api: {
    teamOverviewPeople: () => answers.people,
    teamOverviewCapacity: () => answers.capacity,
    teamOverviewTasks: () => answers.tasks,
  },
}));

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  localStorage.clear();
});

const people: TeamOverviewPeopleResponse = {
  teams: [
    {
      id: 'team',
      name: 'Desenvolvimento',
      people: [
        { userId: 'ana', name: 'Ana Lima', isManager: true },
        { userId: 'rafael', name: 'Rafael Moura', isManager: false },
      ],
    },
  ],
};

function tasksOf(userId: string, assignedCount: number): OverviewPersonTasksResponse {
  return {
    userId,
    workingOn: null,
    assigned: [],
    assignedCount,
    lateCount: 0,
    urgentCount: 0,
    delivered: [],
    deliveredCount: 0,
  };
}

/** A promise and the function that settles it, so a test decides when each part arrives. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

async function show() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['me'], {
    id: 'ana',
    profile: { isAdministrator: false, permissions: ['tasks.assign'], reaches: {} },
  } as never);
  await act(async () =>
    root!.render(
      <QueryClientProvider client={client}>
        <TeamOverviewTeams newTaskBoardId="board" now={new Date(2026, 11, 9, 12, 0)} />
      </QueryClientProvider>,
    ),
  );
  await answersHandedOut();
}

/** Lets the query client hand out the answers that have arrived (it batches on a timer). */
async function answersHandedOut() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const placeholdersIn = (element: Element) =>
  element.querySelectorAll('.team-overview__placeholder').length;

test('the teams and their people show while the capacity and the tasks are still coming', async () => {
  answers.people = Promise.resolve(people);
  answers.capacity = later<TeamOverviewCapacityResponse>().promise;
  answers.tasks = later<TeamOverviewTasksResponse>().promise;
  rememberTeamOpen('ana', 'team', true);

  await show();

  const section = container.querySelector('section[aria-label="Desenvolvimento"]')!;
  expect(section).not.toBeNull();
  expect(section.querySelectorAll('thead th')).toHaveLength(6);
  expect(section.textContent).toContain('Ana Lima');
  expect(section.textContent).toContain('Rafael Moura');
  expect(section.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
  // Em andamento, Capacidade, Abertas and Entregues wait, on each row; + Tarefa does not.
  for (const row of section.querySelectorAll('tbody tr')) {
    expect(placeholdersIn(row)).toBe(4);
    expect(row.querySelector('.team-overview__add-button')).not.toBeNull();
  }
  expect(container.textContent).not.toContain('Carregando…');
});

test('each part fills in as it arrives', async () => {
  const tasks = later<TeamOverviewTasksResponse>();
  answers.people = Promise.resolve(people);
  answers.capacity = later<TeamOverviewCapacityResponse>().promise;
  answers.tasks = tasks.promise;
  rememberTeamOpen('ana', 'team', true);
  await show();

  await act(async () => tasks.settle({ people: [tasksOf('ana', 8), tasksOf('rafael', 3)] }));
  await answersHandedOut();

  const ana = [...container.querySelectorAll('tbody tr')].find((row) =>
    row.textContent?.includes('Ana Lima'),
  )!;
  expect(ana.textContent).toContain('Nenhuma tarefa em andamento');
  expect(ana.querySelector('.team-overview__open')?.textContent).toContain('8');
  // Only Capacidade still waits.
  expect(placeholdersIn(ana)).toBe(1);
  expect(ana.querySelector('.team-overview__capacity .team-overview__placeholder')).not.toBeNull();
});

test('before the people arrive, the page already shows where the teams will be', async () => {
  answers.people = later<TeamOverviewPeopleResponse>().promise;
  answers.capacity = later<TeamOverviewCapacityResponse>().promise;
  answers.tasks = later<TeamOverviewTasksResponse>().promise;

  await show();

  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  // Bars only: teams start folded, so a list here would vanish when they arrive.
  expect(container.querySelector('table')).toBeNull();
  expect(placeholdersIn(container)).toBeGreaterThan(0);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Carregando…');
});
