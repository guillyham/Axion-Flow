// What a permission change puts into the cached `/auth/me`: everything the new profile decides,
// and never the preferences, which may hold a change still waiting to be saved.
import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import { keys } from '../queries.js';
import { refreshOwnPermissions } from './refresh.js';

vi.mock('../api.js', () => ({ api: { me: vi.fn() } }));

afterEach(() => vi.clearAllMocks());

const profile = { id: 'p1', name: 'Membro', isAdministrator: false, permissions: [], reaches: {} };
const cached = {
  id: 'ana',
  role: 'member',
  profile,
  setupAccountExists: false,
  preferences: { theme: 'dark' },
} as unknown as Me;

test('the role, the profile and the alert about the setup account are taken from the server', async () => {
  const client = new QueryClient();
  client.setQueryData(keys.me, cached);
  const mayDeactivate = { ...profile, permissions: ['people.deactivate'] };
  vi.mocked(api.me).mockResolvedValue({
    ...cached,
    role: 'manager',
    profile: mayDeactivate,
    setupAccountExists: true,
    preferences: { theme: 'light' },
  } as unknown as Me);

  await refreshOwnPermissions(client);

  expect(client.getQueryData(keys.me)).toEqual({
    ...cached,
    role: 'manager',
    profile: mayDeactivate,
    setupAccountExists: true,
  });
});

test('the teams are read again: whether people may be added to one’s own depends on the reaches', async () => {
  const client = new QueryClient();
  client.setQueryData(keys.me, cached);
  client.setQueryData(keys.teams, []);
  vi.mocked(api.me).mockResolvedValue(cached);

  await refreshOwnPermissions(client);

  expect(client.getQueryState(keys.teams)?.isInvalidated).toBe(true);
});
