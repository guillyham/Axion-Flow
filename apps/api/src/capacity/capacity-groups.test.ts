import { capacityGroups, countsInGroup } from './capacity-groups.js';

const person = (userId: string, capacityMinutes: number, typeIds: string[] = []) => ({
  userId,
  capacityMinutes,
  typeIds: new Set(typeIds),
  isCountedInCapacity: true,
});

/** A participant whose "Conta na capacidade do sprint" is off. */
const notCounted = (userId: string, capacityMinutes: number, typeIds: string[] = []) => ({
  ...person(userId, capacityMinutes, typeIds),
  isCountedInCapacity: false,
});

test('without team task types everyone is one group that does any type', () => {
  const groups = capacityGroups([person('ana', 600), person('bia', 300, ['teste'])]);
  expect(groups).toEqual([
    {
      userIds: ['ana', 'bia'],
      capacityMinutes: 900,
      typeIds: 'any',
      isTesting: false,
      isNotCounted: false,
    },
  ]);
});

test('teams with types that never meet split the sprint, the biggest capacity first', () => {
  const groups = capacityGroups([
    person('tester', 2400, ['teste']),
    person('dev1', 2400, ['desenvolvimento', 'revisao']),
    person('dev2', 2400, ['revisao']),
  ]);
  expect(groups).toEqual([
    {
      userIds: ['dev1', 'dev2'],
      capacityMinutes: 4800,
      typeIds: new Set(['desenvolvimento', 'revisao']),
      isTesting: false,
      isNotCounted: false,
    },
    {
      userIds: ['tester'],
      capacityMinutes: 2400,
      typeIds: new Set(['teste']),
      isTesting: false,
      isNotCounted: false,
    },
  ]);
});

test('one shared type joins two teams into one group', () => {
  const groups = capacityGroups([
    person('dev', 600, ['desenvolvimento', 'teste']),
    person('tester', 600, ['teste']),
  ]);
  expect(groups.map((group) => group.userIds)).toEqual([['dev', 'tester']]);
});

test('work counts in the main group unless another group does its type', () => {
  const [main, apart] = capacityGroups([
    person('dev', 600, ['desenvolvimento']),
    person('tester', 300, ['teste']),
  ]);
  const others = [apart!];
  expect(countsInGroup('desenvolvimento', main!, others)).toBe(true);
  expect(countsInGroup('teste', main!, others)).toBe(false);
  expect(countsInGroup(null, main!, others)).toBe(true);
  expect(countsInGroup('suporte', main!, others)).toBe(true);
});

// Test work is always apart from the sprint's hours (owner, 2026-12-03): the types whose kind of
// work is Teste (task_types.work_kind).
const testTypes = new Set(['teste']);

test('test work never counts in the main group, even without team task types', () => {
  const [everyone] = capacityGroups([person('ana', 600), person('bia', 300)], testTypes);
  expect(countsInGroup('teste', everyone!, [], testTypes)).toBe(false);
  expect(countsInGroup('desenvolvimento', everyone!, [], testTypes)).toBe(true);
  expect(countsInGroup(null, everyone!, [], testTypes)).toBe(true);
});

test('people whose team types are all test work are apart, even when they meet another team', () => {
  const groups = capacityGroups(
    [person('dev', 600, ['desenvolvimento', 'teste']), person('tester', 600, ['teste'])],
    testTypes,
  );
  expect(groups).toEqual([
    {
      userIds: ['dev'],
      capacityMinutes: 600,
      typeIds: new Set(['desenvolvimento', 'teste']),
      isTesting: false,
      isNotCounted: false,
    },
    {
      userIds: ['tester'],
      capacityMinutes: 600,
      typeIds: new Set(['teste']),
      isTesting: true,
      isNotCounted: false,
    },
  ]);
});

test('testers stay apart however many hours they have, and when someone does any type', () => {
  const groups = capacityGroups(
    [person('dev', 300), person('tester1', 600, ['teste']), person('tester2', 600, ['teste'])],
    testTypes,
  );
  expect(groups.map((group) => [group.userIds, group.isTesting])).toEqual([
    [['dev'], false],
    [['tester1', 'tester2'], true],
  ]);
});

// Owner, 2026-12-04: Felipe is in QA, not the dev team; counting his hours made the sprint's
// numbers wrong. A participant can be taken out of the sprint's capacity and stay in the sprint.
test('a participant not counted in the capacity is apart, and takes no type with them', () => {
  const groups = capacityGroups([
    person('dev1', 4800),
    notCounted('felipe', 4800, ['desenvolvimento']),
    person('dev2', 4800),
  ]);

  expect(groups).toEqual([
    {
      userIds: ['dev1', 'dev2'],
      capacityMinutes: 9600,
      typeIds: 'any',
      isTesting: false,
      isNotCounted: false,
    },
    {
      userIds: ['felipe'],
      capacityMinutes: 4800,
      typeIds: new Set(),
      isTesting: false,
      isNotCounted: true,
    },
  ]);
  const [main, apart] = groups;
  expect(countsInGroup('desenvolvimento', main!, [apart!])).toBe(true);
});

test('someone not counted who does any type does not join everyone into one group', () => {
  const groups = capacityGroups([
    notCounted('felipe', 600),
    person('dev', 600, ['desenvolvimento']),
    person('tester', 600, ['teste']),
  ]);

  expect(groups.map((group) => [group.userIds, group.isNotCounted])).toEqual([
    [['dev'], false],
    [['tester'], false],
    [['felipe'], true],
  ]);
});
