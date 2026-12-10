// @vitest-environment happy-dom
// Bug, 2026-12-10 (owner): Configurações › Usuários showed only "Carregando…" on an empty panel
// until the people arrived, and so did the panel's other sections. Now a section draws at once,
// its title, search and column headings, with placeholder rows where its items will be, and they
// fill in as they arrive, as Equipes and the boards do. Made-up people; requests are mocked and
// held until each test lets them through.
import type { ClientResponse, ProjectResponse, TeamResponse, UserResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { ClientsTab } from './ClientsTab.js';
import { TabState } from './TabState.js';
import { UsersTab } from './UsersTab.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: {
    me: vi.fn(),
    users: vi.fn(),
    teams: vi.fn(),
    clients: vi.fn(),
    projects: vi.fn(),
    permissionProfiles: vi.fn(),
    workSchedule: vi.fn(),
    timeOff: vi.fn(),
  },
}));

/** A promise the test resolves or rejects when it chooses. */
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolveWith, rejectWith) => {
    resolve = resolveWith;
    reject = rejectWith;
  });
  return { promise, resolve, reject };
}

const iara = {
  id: 'u1',
  name: 'Iara Montes',
  username: 'iara',
  email: null,
  profileId: 'p-member',
  isActive: true,
} as UserResponse;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.me).mockResolvedValue({
    id: 'u1',
    profile: {
      permissions: ['people.edit', 'people.bind_profiles'],
      isAdministrator: true,
      reaches: {},
    },
  } as unknown as Awaited<ReturnType<typeof api.me>>);
  vi.mocked(api.teams).mockResolvedValue([] as TeamResponse[]);
  vi.mocked(api.workSchedule).mockReturnValue(new Promise(() => undefined));
  vi.mocked(api.timeOff).mockResolvedValue({ items: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

async function show(content: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{content}</QueryClientProvider>);
  });
  await settle();
}

async function settle() {
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const placeholders = () => container.querySelectorAll('.placeholder-bar');
const columnHeadings = () =>
  [...container.querySelectorAll('thead th')].map((heading) => heading.textContent);
/** What the page says as text a person sees, leaving out what only screen readers hear. */
const visibleNotice = () => container.querySelector('p.notice');

test('Usuários draws its title, search and column headings while the people come', async () => {
  const users = held<UserResponse[]>();
  const profiles = held<Awaited<ReturnType<typeof api.permissionProfiles>>>();
  vi.mocked(api.users).mockReturnValue(users.promise);
  vi.mocked(api.permissionProfiles).mockReturnValue(profiles.promise);

  await show(<UsersTab />);

  expect(container.querySelector('h3')?.textContent).toBe('Usuários');
  expect(container.querySelector('input[type="search"]')).not.toBeNull();
  expect(columnHeadings()).toEqual(['Pessoa', 'Perfil', 'Jornada', 'Férias']);
  expect(container.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
  expect(placeholders().length).toBeGreaterThan(0);
  expect(visibleNotice()).toBeNull();
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Carregando…');

  await act(async () => {
    users.resolve([iara]);
    profiles.resolve([{ id: 'p-member', name: 'Membro' }] as Awaited<
      ReturnType<typeof api.permissionProfiles>
    >);
  });
  await settle();

  expect(container.querySelector('tbody')?.textContent).toContain('Iara Montes');
  expect(container.querySelector('table')?.getAttribute('aria-busy')).not.toBe('true');
  expect(columnHeadings()).toEqual(['Pessoa', 'Perfil', 'Jornada', 'Férias']);
  expect(container.querySelector('tbody .placeholder-bar')).toBeNull();
});

test('a list section shows placeholder rows under its title and search while it loads', async () => {
  vi.mocked(api.clients).mockReturnValue(new Promise<ClientResponse[]>(() => undefined));
  vi.mocked(api.projects).mockResolvedValue([] as ProjectResponse[]);

  await show(<ClientsTab />);

  expect(container.querySelector('h3')?.textContent).toBe('Clientes');
  expect(container.querySelector('input[type="search"]')).not.toBeNull();
  expect(container.querySelector('ul')?.getAttribute('aria-busy')).toBe('true');
  expect(placeholders().length).toBeGreaterThan(0);
  expect(visibleNotice()).toBeNull();
});

test('a list section that could not load says so in place of the placeholders', async () => {
  vi.mocked(api.clients).mockRejectedValue(new Error('offline'));
  vi.mocked(api.projects).mockResolvedValue([] as ProjectResponse[]);

  await show(<ClientsTab />);

  expect(container.querySelector('h3')?.textContent).toBe('Clientes');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'Algo deu errado. Tente de novo.',
  );
  expect(placeholders()).toHaveLength(0);
});

test('a section that is not a list shows placeholder lines, busy, while it loads', async () => {
  await show(<TabState error={null} />);

  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(placeholders().length).toBeGreaterThan(0);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Carregando…');
  expect(visibleNotice()).toBeNull();
});
