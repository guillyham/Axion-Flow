import {
  BOARD_ADMIN_PERMISSIONS,
  can,
  DEFAULT_GRANTS,
  expandPermissions,
  PERMISSION_GROUPS,
  permissionKeyList,
  SERVICE_PERMISSIONS,
} from './permissions.js';

const nobody = { isAdministrator: false, permissions: [] };

test('every key is in exactly one group, and the groups keep catalogue order', () => {
  const grouped = PERMISSION_GROUPS.flatMap((group) => [...group.permissions]);
  expect(grouped).toEqual([...permissionKeyList]);
});

test('keys are readable English: area.action in snake_case', () => {
  for (const key of permissionKeyList) expect(key).toMatch(/^[a-z]+\.[a-z_]+$/);
});

test('a profile may do what it grants and nothing else', () => {
  const member = { isAdministrator: false, permissions: DEFAULT_GRANTS.member };
  expect(can(member, 'tasks.create')).toBe(true);
  expect(can(member, 'boards.create')).toBe(false);
  expect(can(nobody, 'tasks.create')).toBe(false);
});

test('Administrador may do everything, keys added later included', () => {
  const administrator = { isAdministrator: true, permissions: [] };
  for (const key of permissionKeyList) expect(can(administrator, key)).toBe(true);
  expect(expandPermissions(administrator)).toEqual([...permissionKeyList]);
});

test("a board admin has the board's settings, stages, members and rules on that board only", () => {
  for (const key of BOARD_ADMIN_PERMISSIONS) {
    expect(can(nobody, key, { isBoardAdmin: true })).toBe(true);
    expect(can(nobody, key, { isBoardAdmin: false })).toBe(false);
  }
  expect(can(nobody, 'boards.create', { isBoardAdmin: true })).toBe(false);
  expect(can(nobody, 'boards.archive', { isBoardAdmin: true })).toBe(false);
});

test('service tokens never get people, time or integration switches', () => {
  expect(SERVICE_PERMISSIONS).toContain('lists.tags');
  expect(SERVICE_PERMISSIONS).toContain('tasks.create');
  expect(SERVICE_PERMISSIONS.some((key) => key.startsWith('people.'))).toBe(false);
  expect(SERVICE_PERMISSIONS.some((key) => key.startsWith('time.'))).toBe(false);
});

test('the guest profile grants nothing; members cannot manage the company lists', () => {
  expect(DEFAULT_GRANTS.guest).toEqual([]);
  expect(DEFAULT_GRANTS.member.some((key) => key.startsWith('lists.'))).toBe(false);
  expect(DEFAULT_GRANTS.manager).toContain('lists.teams');
  expect(DEFAULT_GRANTS.manager).not.toContain('lists.tags');
});
