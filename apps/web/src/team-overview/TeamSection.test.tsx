// @vitest-environment happy-dom
// One team of Equipes as a list (owner's direction B, docs/design/2026-12-04-equipes): text column
// headings, the person with "líder" under the name, what they are working on or "Nenhuma tarefa em
// andamento", their open and delivered counts, "+ Tarefa", and a summary beside the team's name.
import type { OverviewPersonResponse, TeamOverviewResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { isTeamOpen, rememberTeamOpen } from './openTeams.js';
import { TeamSection } from './TeamSection.js';

// The links and avatars need no router or people list to be checked here.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../components/usePhotoUrl.js', () => ({ usePhotoUrl: () => null }));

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

const now = new Date(2026, 11, 4, 12, 0);

function person(changes: Partial<OverviewPersonResponse>): OverviewPersonResponse {
  return {
    userId: 'user',
    name: 'Pessoa',
    isManager: false,
    workingOn: null,
    assigned: [],
    assignedCount: 0,
    lateCount: 0,
    urgentCount: 0,
    delivered: [],
    deliveredCount: 0,
    ...changes,
  };
}

const team: TeamOverviewResponse['teams'][number] = {
  id: 'team',
  name: 'Desenvolvimento',
  people: [
    person({
      userId: 'ana',
      name: 'Ana Lima',
      isManager: true,
      workingOn: {
        number: 64173,
        title: 'Análise das APIs',
        clientName: 'Cliente Beta',
        projectName: 'Operação',
        since: new Date(2026, 11, 4, 9, 12).toISOString(),
      },
      assignedCount: 8,
      lateCount: 2,
      urgentCount: 1,
      deliveredCount: 4,
    }),
    person({ userId: 'rafael', name: 'Rafael Moura', assignedCount: 3, deliveredCount: 1 }),
  ],
};

/** The team as someone who opened it before finds it. */
function showOpen(assignReach: 'own' | 'all' = 'all') {
  rememberTeamOpen('rafael', 'team', true);
  show(assignReach);
}

function show(assignReach: 'own' | 'all' = 'all') {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['me'], {
    id: 'rafael',
    profile: {
      isAdministrator: false,
      permissions: ['tasks.assign'],
      reaches: { 'tasks.assign': assignReach },
    },
  } as never);
  client.setQueryData(['board', 'board', 'people'], {
    userIds: ['ana', 'rafael'],
    people: [
      { id: 'ana', assignable: assignReach === 'all' },
      { id: 'rafael', assignable: true },
    ],
  });
  // The screen gets the people, their tasks and their capacity apart (TeamOverviewTeams.tsx).
  const people = team.people.map(({ userId, name, isManager }) => ({ userId, name, isManager }));
  const tasks = new Map(
    team.people.map(({ name: _name, isManager: _isManager, availability: _capacity, ...work }) => [
      work.userId,
      work,
    ]),
  );
  const capacities = new Map(team.people.map((person) => [person.userId, null]));
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <TeamSection
          team={{ id: team.id, name: team.name, people }}
          capacity={{ state: 'ready', byPerson: capacities }}
          tasks={{ state: 'ready', byPerson: tasks }}
          newTaskBoardId="board"
          now={now}
        />
      </QueryClientProvider>,
    ),
  );
}

function rowOf(name: string): HTMLElement {
  const rows = [...container.querySelectorAll<HTMLElement>('tbody tr')];
  return rows.find((row) => row.textContent?.includes(name))!;
}

test('the columns are named in words, with no RR, Seguindo or Abertas para outros', () => {
  showOpen();

  const headings = [...container.querySelectorAll('thead th')].map((cell) => cell.textContent);
  expect(headings.slice(0, 5)).toEqual([
    'Pessoa',
    'Em andamento',
    'Capacidade',
    'Abertas',
    'Entregues · 7 dias',
  ]);
  expect(container.textContent).not.toMatch(/RR|Seguindo|para outros/);
});

test('the leader has "líder" under the name, not a badge with a star', () => {
  showOpen();

  const ana = rowOf('Ana Lima');
  expect(ana.querySelector('.team-overview__leader')?.textContent).toBe('líder');
  expect(ana.querySelector('svg.icon--star, .team-overview__leader svg')).toBeNull();
});

test('a task in progress shows where it is and since when; nobody working says so', () => {
  showOpen();

  const ana = rowOf('Ana Lima');
  expect(ana.textContent).toContain('#64173');
  expect(ana.querySelector('.team-overview__where')?.textContent).toMatch(
    /^Cliente Beta · Operação · na etapa desde 09:12$/,
  );
  expect(ana.classList).toContain('team-overview__row--working');
  expect(rowOf('Rafael Moura').textContent).toContain('Nenhuma tarefa em andamento');
  expect(rowOf('Rafael Moura').classList).not.toContain('team-overview__row--working');
});

test('Abertas shows the late and urgent counts beside the number', () => {
  showOpen();

  const ana = rowOf('Ana Lima');
  expect(ana.textContent).toContain('2 atrasadas');
  expect(ana.textContent).toContain('1 urgente');
});

test('+ Tarefa is only for whom the person may assign there', () => {
  showOpen('own');
  expect(rowOf('Rafael Moura').querySelector('.team-overview__add-button')).not.toBeNull();
  expect(rowOf('Ana Lima').querySelector('.team-overview__add-button')).toBeNull();
});

test('+ Tarefa is named for the person', () => {
  showOpen();

  const button = rowOf('Rafael Moura').querySelector(
    'button[aria-label="Nova tarefa para Rafael Moura"]',
  );
  expect(button?.textContent).toBe('Tarefa');
});

test('the team line sums who is working, the open tasks and the deliveries', () => {
  showOpen();

  const summary = container.querySelector('.team-overview__summary')?.textContent;
  expect(summary).toBe('1 com tarefa em andamento11 abertas5 entregues em 7 dias');
});

// Owner, 2026-12-15: "its meant to be on by default". The page opened with every list unfolded.
test('a team starts folded, its summary still on the bar', () => {
  show();

  expect(container.querySelector('table')).toBeNull();
  expect(container.querySelector('.team-overview__toggle')?.getAttribute('aria-expanded')).toBe(
    'false',
  );
  expect(container.querySelector('.team-overview__summary')?.textContent).toContain('11 abertas');
});

test('a team someone opened is still open the next time, for that person only', () => {
  show();
  act(() => container.querySelector<HTMLButtonElement>('.team-overview__toggle')!.click());
  expect(container.querySelector('table')).not.toBeNull();
  act(() => root?.unmount());
  container.remove();

  show();
  expect(container.querySelector('table')).not.toBeNull();
  expect(isTeamOpen('rafael', 'team')).toBe(true);
  expect(isTeamOpen('ana', 'team')).toBe(false);
});
