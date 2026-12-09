// @vitest-environment happy-dom
// Configurações › Usuários as a table like Runrun.it's users list (owner, 2026-12-09): Pessoa,
// E-mail, Perfil, Jornada and Férias, every heading sorting the people. Made-up people; requests
// are mocked.
import type { TeamResponse, UserResponse, WorkScheduleResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { UsersTab } from './UsersTab.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: {
    me: vi.fn(),
    users: vi.fn(),
    teams: vi.fn(),
    permissionProfiles: vi.fn(),
    workSchedule: vi.fn(),
    timeOff: vi.fn(),
  },
}));

const person = (id: string, name: string, email: string | null, profileId: string) =>
  ({
    id,
    name,
    username: name.split(' ')[0]!.toLowerCase(),
    email,
    profileId,
    isActive: true,
  }) as UserResponse;
const ana = person('u1', 'Ana Prado', 'ana@example.com', 'p-member');
const bruno = person('u2', 'Bruno Lima', null, 'p-admin');
const carla = person('u3', 'Carla Dias', 'carla@example.com', 'p-member');

type Weekday = WorkScheduleResponse['days'][number]['weekday'];
const WORKDAYS: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const day = (weekday: Weekday, workMinutes: number) => ({
  weekday,
  workMinutes,
  startsAt: null,
  endsAt: null,
  lunchStartsAt: null,
  lunchEndsAt: null,
});
/** Monday to Friday, `hours` a day. */
const week = (hours: number): WorkScheduleResponse => ({
  days: WORKDAYS.map((weekday) => day(weekday, hours * 60)),
  isDefault: false,
  holidays: [],
});
const weeks: Record<string, WorkScheduleResponse> = {
  u1: week(8),
  u2: week(6),
  u3: week(9),
};
const periodsOff: Record<string, { startsOn: string; endsOn: string }[]> = {
  u1: [],
  u2: [{ startsOn: '2026-12-20', endsOn: '2027-01-03' }],
  u3: [{ startsOn: '2026-12-07', endsOn: '2026-12-11' }],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00'));
  vi.mocked(api.me).mockResolvedValue({
    id: 'u1',
    profile: { permissions: ['people.edit'], isAdministrator: true },
  } as unknown as Awaited<ReturnType<typeof api.me>>);
  vi.mocked(api.users).mockResolvedValue([carla, ana, bruno]);
  vi.mocked(api.teams).mockResolvedValue([] as TeamResponse[]);
  vi.mocked(api.permissionProfiles).mockResolvedValue([
    { id: 'p-member', name: 'Membro' },
    { id: 'p-admin', name: 'Administrador' },
  ] as Awaited<ReturnType<typeof api.permissionProfiles>>);
  vi.mocked(api.workSchedule).mockImplementation(async (id) => weeks[id]!);
  vi.mocked(api.timeOff).mockImplementation(async (id) => ({
    items: periodsOff[id]!.map((period, index) => ({ id: `t${index}`, note: null, ...period })),
  }));

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <UsersTab />
      </QueryClientProvider>,
    );
  });
  // The users list, then each person's week and time off.
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  expect(container.querySelector('table')).not.toBeNull();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const headings = () => [...container.querySelectorAll('thead th')];
const heading = (label: string) => headings().find((th) => th.textContent === label)!;
const names = () =>
  [...container.querySelectorAll('tbody tr .person-name__name')].map((name) => name.textContent);
const rowOf = (name: string) =>
  [...container.querySelectorAll('tbody tr')].find((row) => row.textContent!.includes(name))!;
const cells = (name: string) => [...rowOf(name).querySelectorAll('td')].map((td) => td.textContent);

async function sortBy(label: string) {
  await act(async () => heading(label).querySelector('button')!.click());
}

test('the columns are Pessoa, E-mail, Perfil, Jornada and Férias, people by name first', () => {
  expect(headings().map((th) => th.textContent)).toEqual([
    'Pessoa',
    'E-mail',
    'Perfil',
    'Jornada',
    'Férias',
  ]);
  expect(heading('Pessoa').getAttribute('aria-sort')).toBe('ascending');
  expect(names()).toEqual(['Ana Prado', 'Bruno Lima', 'Carla Dias']);
});

test('a row shows the email, the profile, the week and when the person is off', () => {
  expect(cells('Carla Dias').slice(1)).toEqual([
    'carla@example.com',
    'Membro',
    '45 h/semana',
    'Até 11/12',
  ]);
  expect(cells('Bruno Lima').slice(1)).toEqual([
    '–',
    'Administrador',
    '30 h/semana',
    'A partir de 20/12',
  ]);
  expect(cells('Ana Prado').at(-1)).toBe('–');
});

test('Jornada sorts the longest week first, and a second click turns it around', async () => {
  await sortBy('Jornada');
  expect(heading('Jornada').getAttribute('aria-sort')).toBe('descending');
  expect(names()).toEqual(['Carla Dias', 'Ana Prado', 'Bruno Lima']);

  await sortBy('Jornada');
  expect(names()).toEqual(['Bruno Lima', 'Ana Prado', 'Carla Dias']);
});

test('Férias puts who is away first, then who goes next', async () => {
  await sortBy('Férias');
  expect(names()).toEqual(['Carla Dias', 'Bruno Lima', 'Ana Prado']);
});

test('E-mail sorts A to Z, and someone without one stays last', async () => {
  await sortBy('E-mail');
  expect(names()).toEqual(['Ana Prado', 'Carla Dias', 'Bruno Lima']);
});
