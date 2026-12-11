import {
  BOARD_ACTION_PERMISSIONS,
  can,
  DEFAULT_GRANTS,
  expandPermissions,
  firstGrantBeyond,
  hasTeamReach,
  switchesAtTeam,
  canSomewhere,
  isWithinReach,
  reachOf,
  REACHES,
  reachList,
  widestReach,
  PERMISSION_GROUPS,
  permissionKeyList,
  SERVICE_PERMISSIONS,
} from './permissions.js';
import type { PermissionHolder, PermissionKey } from './permissions.js';

const nobody = { isAdministrator: false, permissions: [], reaches: {} };

test('the catalogue has 30 keys, each in exactly one group of Perfis', () => {
  expect(permissionKeyList).toHaveLength(30);
  const grouped = PERMISSION_GROUPS.flatMap((group) => [...group.permissions]);
  expect(grouped.sort()).toEqual([...permissionKeyList].sort());
});

test('keys are readable English: area.action in snake_case', () => {
  for (const key of permissionKeyList) expect(key).toMatch(/^[a-z]+\.[a-z_]+$/);
});

test('a profile may do what it grants and nothing else', () => {
  const member = holding(DEFAULT_GRANTS.member.map((grant) => grant.key));
  expect(can(member, 'tasks.create')).toBe(true);
  expect(can(member, 'boards.create')).toBe(false);
  expect(can(nobody, 'tasks.create')).toBe(false);
});

test('Administrador may do everything, keys added later included', () => {
  const administrator = { isAdministrator: true, permissions: [], reaches: {} };
  for (const key of permissionKeyList) expect(can(administrator, key)).toBe(true);
  expect(expandPermissions(administrator)).toEqual([...permissionKeyList]);
});

test('a board admin has a board line only when their profile has it on (the company can take it away)', () => {
  for (const key of BOARD_ACTION_PERMISSIONS) {
    expect(can(nobody, key, { isBoardAdmin: true })).toBe(false);
    const atAdministered = holding([key], { [key]: 'administered' });
    expect(can(atAdministered, key, { isBoardAdmin: true })).toBe(true);
    expect(can(atAdministered, key, { isBoardAdmin: false })).toBe(false);
  }
  expect(can(nobody, 'boards.create', { isBoardAdmin: true })).toBe(false);
});

test('Gestor and Membro start with the four board lines at os que administra; Convidado none', () => {
  const boardLines = BOARD_ACTION_PERMISSIONS.filter((key) => key !== 'boards.archive');
  expect(boardLines).toHaveLength(4);
  for (const role of ['manager', 'member'] as const) {
    for (const key of boardLines) {
      expect(DEFAULT_GRANTS[role]).toContainEqual({ key, reach: 'administered' });
    }
    expect(DEFAULT_GRANTS[role].some((grant) => grant.key === 'boards.archive')).toBe(false);
  }
  expect(DEFAULT_GRANTS.guest).toEqual([]);
});

test('service tokens never get people, time or integration switches', () => {
  expect(SERVICE_PERMISSIONS).toContain('lists.tags');
  expect(SERVICE_PERMISSIONS).toContain('tasks.create');
  expect(SERVICE_PERMISSIONS.some((key) => key.startsWith('people.'))).toBe(false);
  expect(SERVICE_PERMISSIONS.some((key) => key.startsWith('time.'))).toBe(false);
  // The calendar asked Editar pessoas before it had a switch, which tokens never had.
  expect(SERVICE_PERMISSIONS).not.toContain('lists.schedules_and_calendar');
  expect(SERVICE_PERMISSIONS).toContain('lists.justification_reasons');
});

test('the guest profile grants nothing; members cannot manage the company lists', () => {
  expect(DEFAULT_GRANTS.guest).toEqual([]);
  const keysOf = (role: 'manager' | 'member') => DEFAULT_GRANTS[role].map((grant) => grant.key);
  expect(keysOf('member').some((key) => key.startsWith('lists.'))).toBe(false);
  expect(keysOf('manager')).toContain('lists.teams');
  expect(keysOf('manager')).not.toContain('lists.tags');
});

const holding = (
  permissions: PermissionKey[],
  reaches: PermissionHolder['reaches'] = {},
): PermissionHolder => ({ isAdministrator: false, permissions, reaches });

test('Editar tarefas replaces working on one’s own tasks and editing others’', () => {
  expect(permissionKeyList).toContain('tasks.edit');
  expect(permissionKeyList).toContain('tasks.assign');
  expect(permissionKeyList).not.toContain('tasks.work_on_own');
  expect(permissionKeyList).not.toContain('tasks.edit_others');
});

test('Gestor and Membro edit, assign and delete at todas, said explicitly, as converted profiles do', () => {
  for (const grants of [DEFAULT_GRANTS.manager, DEFAULT_GRANTS.member]) {
    for (const key of ['tasks.edit', 'tasks.assign', 'tasks.delete'])
      expect(grants).toContainEqual({ key, reach: 'all' });
    const withReaches = grants.filter((grant) => REACHES[grant.key] !== undefined);
    expect(withReaches.filter((grant) => grant.reach === null)).toEqual([]);
  }
  expect(DEFAULT_GRANTS.manager).toContainEqual({ key: 'time.see_others', reach: 'all' });
});

test('switchesAtTeam: the switches that grow with the holder’s teams', () => {
  const holder = holding(['tasks.delete', 'tasks.edit', 'people.edit', 'lists.teams'], {
    'tasks.delete': 'team',
    'tasks.edit': 'own',
    'people.edit': 'team',
    // Off: how far it would reach does not count.
    'time.see_others': 'team',
  });
  expect(switchesAtTeam(holder)).toEqual(['tasks.delete', 'people.edit']);
  expect(switchesAtTeam({ isAdministrator: true, permissions: [], reaches: {} })).toEqual([]);
});

test('hasTeamReach: whether any switch that is on reaches only the team', () => {
  expect(hasTeamReach(holding(['tasks.delete', 'tasks.edit'], { 'tasks.delete': 'team' }))).toBe(
    true,
  );
  expect(hasTeamReach(holding(['tasks.delete', 'tasks.edit'], { 'tasks.delete': 'own' }))).toBe(
    false,
  );
  expect(hasTeamReach(holding(['tasks.edit']))).toBe(false);
  expect(hasTeamReach({ isAdministrator: true, permissions: [], reaches: {} })).toBe(false);
});

test('reaches are listed narrowest first, and the four words are known', () => {
  expect(reachList).toEqual(['own', 'team', 'all', 'administered']);
  expect(REACHES['tasks.delete']).toEqual(['own', 'team', 'all']);
  expect(REACHES['boards.edit_stages']).toEqual(['administered', 'all']);
  expect(REACHES['people.edit']).toEqual(['team', 'all']);
  expect(REACHES['boards.create']).toBeUndefined();
  expect(widestReach('tasks.delete')).toBe('all');
  expect(widestReach('boards.create')).toBeNull();
});

test('at team reach, an own or team task is allowed, another is not, nor is no target', () => {
  const holder = holding(['tasks.delete'], { 'tasks.delete': 'team' });
  expect(can(holder, 'tasks.delete', { relation: 'own' })).toBe(true);
  expect(can(holder, 'tasks.delete', { relation: 'team' })).toBe(true);
  expect(can(holder, 'tasks.delete', { relation: 'other' })).toBe(false);
  expect(can(holder, 'tasks.delete')).toBe(false);
});

test('an own task is within team reach even for someone in no team', () => {
  const holder = holding(['tasks.delete'], { 'tasks.delete': 'team' });
  expect(can(holder, 'tasks.delete', { relation: 'own' })).toBe(true);
  expect(can(holder, 'tasks.delete', { relation: 'other' })).toBe(false);
});

test('at own reach only the own relation passes; at all reach anything does', () => {
  const own = holding(['tasks.edit'], { 'tasks.edit': 'own' });
  expect(can(own, 'tasks.edit', { relation: 'own' })).toBe(true);
  expect(can(own, 'tasks.edit', { relation: 'team' })).toBe(false);
  const all = holding(['tasks.edit'], { 'tasks.edit': 'all' });
  expect(can(all, 'tasks.edit')).toBe(true);
  expect(can(all, 'tasks.edit', { relation: 'other' })).toBe(true);
});

test('at administered reach the actor must administer the board', () => {
  const holder = holding(['boards.edit_stages'], { 'boards.edit_stages': 'administered' });
  expect(can(holder, 'boards.edit_stages', { isBoardAdmin: true })).toBe(true);
  expect(can(holder, 'boards.edit_stages', { isBoardAdmin: false })).toBe(false);
  expect(can(holder, 'boards.edit_stages')).toBe(false);
});

test('a key that is on with no stored reach counts as its widest reach', () => {
  const stored = holding(['tasks.delete', 'boards.edit_stages', 'people.edit']);
  expect(can(stored, 'tasks.delete')).toBe(true);
  expect(can(stored, 'tasks.delete', { relation: 'other' })).toBe(true);
  expect(can(stored, 'boards.edit_stages')).toBe(true);
  expect(reachOf(stored, 'people.edit')).toBe('all');
});

test('a key off is false at any target; a key without reaches needs none', () => {
  expect(can(nobody, 'tasks.delete', { relation: 'own' })).toBe(false);
  expect(can(holding(['boards.create']), 'boards.create')).toBe(true);
});

test('Administrador may do every key with any target, at its widest reach', () => {
  const administrator = { isAdministrator: true, permissions: [], reaches: {} };
  for (const key of permissionKeyList) {
    expect(can(administrator, key, { relation: 'other' })).toBe(true);
    expect(can(administrator, key)).toBe(true);
  }
  expect(reachOf(administrator, 'tasks.delete')).toBe('all');
  expect(reachOf(administrator, 'boards.create')).toBeNull();
});

test('canSomewhere is true at any reach and false when the key is off', () => {
  const holder = holding(['tasks.delete'], { 'tasks.delete': 'own' });
  expect(canSomewhere(holder, 'tasks.delete')).toBe(true);
  expect(canSomewhere(holder, 'tasks.edit')).toBe(false);
  expect(reachOf(holder, 'tasks.delete')).toBe('own');
  expect(reachOf(holder, 'tasks.edit')).toBeNull();
});

test("isWithinReach compares by the key's own order, for the Gerenciar perfis ceiling", () => {
  expect(isWithinReach('all', 'team', 'tasks.delete')).toBe(false);
  expect(isWithinReach('own', 'team', 'tasks.delete')).toBe(true);
  expect(isWithinReach('team', 'team', 'tasks.delete')).toBe(true);
  expect(isWithinReach('own', 'team', 'people.edit')).toBe(false);
});

describe('firstGrantBeyond, the ceiling of Gerenciar perfis and Vincular perfis', () => {
  const holder = holding(['lists.tags', 'tasks.delete'], { 'tasks.delete': 'team' });

  test('null when the holder has every switch, each at least that far', () => {
    expect(firstGrantBeyond(holder, [])).toBeNull();
    expect(
      firstGrantBeyond(holder, [
        { key: 'lists.tags', reach: null },
        { key: 'tasks.delete', reach: 'own' },
      ]),
    ).toBeNull();
  });

  test('the switch the holder does not have', () => {
    const missing = { key: 'lists.teams', reach: null } as const;
    expect(firstGrantBeyond(holder, [{ key: 'lists.tags', reach: null }, missing])).toBe(missing);
  });

  test('the switch that reaches further than the holder’s', () => {
    const wider = { key: 'tasks.delete', reach: 'all' } as const;
    expect(firstGrantBeyond(holder, [wider])).toBe(wider);
  });

  test('a grant without its reach counts as the widest, as everywhere', () => {
    const unstated = { key: 'tasks.delete', reach: null } as const;
    expect(firstGrantBeyond(holder, [unstated])).toBe(unstated);
  });

  test('nothing is beyond Administrador', () => {
    const everything = permissionKeyList.map((key) => ({ key, reach: widestReach(key) }));
    const administrator = { isAdministrator: true, permissions: [], reaches: {} };
    expect(firstGrantBeyond(administrator, everything)).toBeNull();
  });
});
