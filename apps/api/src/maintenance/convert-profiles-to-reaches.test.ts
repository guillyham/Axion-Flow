// The 1:1 port of permission profiles to reaches (docs/permissions.md; the spec's "The 1:1 port"
// table): each row of the table is a profile stored the old way, converted at start and compared
// with the switches and reaches it must end with. Running it again changes nothing.
import { events, permissionProfileGrants, permissionProfiles, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId, permissionKeyList, type Grant, type StoredEvent } from '@rr/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { justifyDay } from '../commands/time-justifications.js';
import { userActor } from '../commands/users.js';
import { createTestUser, seedCompany, type TestUser } from '../test/helpers.js';
import { convertProfilesOfEveryCompany } from './convert-profiles-to-reaches.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let admin: TestUser;
const now = new Date('2026-12-10T12:00:00Z');

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
});

afterAll(async () => {
  await drop?.();
});

let sequence = 0;

/**
 * A custom profile stored the way profiles were before reaches: these keys, as their strings,
 * with no reach, and not yet converted.
 */
async function oldProfile(keys: string[], reaches: Record<string, string> = {}): Promise<string> {
  const id = newId();
  await db.insert(permissionProfiles).values({
    id,
    companyId,
    name: `Perfil antigo ${++sequence}`,
    description: '',
    createdAt: now,
    updatedAt: now,
  });
  if (keys.length > 0) {
    await db.insert(permissionProfileGrants).values(
      keys.map((permissionKey) => ({
        profileId: id,
        companyId,
        permissionKey,
        reach: (reaches[permissionKey] ?? null) as never,
        createdAt: now,
      })),
    );
  }
  return id;
}

/** The rows of a profile as stored, in catalogue order. */
async function storedGrants(profileId: string): Promise<Grant[]> {
  const rows = await db
    .select({ key: permissionProfileGrants.permissionKey, reach: permissionProfileGrants.reach })
    .from(permissionProfileGrants)
    .where(eq(permissionProfileGrants.profileId, profileId));
  const position = (key: string) => permissionKeyList.indexOf(key as never);
  return rows
    .map((row) => ({ key: row.key, reach: row.reach }) as Grant)
    .sort((a, b) => position(a.key) - position(b.key));
}

async function updatedEvents(profileId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, profileId), eq(events.type, 'permission_profile.updated')))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function hasReaches(profileId: string): Promise<boolean> {
  const [row] = await db
    .select({ hasReaches: permissionProfiles.hasReaches })
    .from(permissionProfiles)
    .where(eq(permissionProfiles.id, profileId));
  return row!.hasReaches;
}

/** The four board-admin lines every converted profile gets when it lacked them. */
const ADMINISTERED_BOARD_LINES: Grant[] = [
  { key: 'boards.edit_settings', reach: 'administered' },
  { key: 'boards.edit_stages', reach: 'administered' },
  { key: 'boards.manage_members', reach: 'administered' },
  { key: 'boards.manage_rules', reach: 'administered' },
];

// One row per line of the spec's port table: what was stored, and what it must become.
const portTable: { row: string; stored: string[]; expected: Grant[] }[] = [
  {
    row: 'every board switch on: each line at todos, Criar quadros as it was',
    stored: [
      'boards.create',
      'boards.edit_settings',
      'boards.edit_stages',
      'boards.manage_members',
      'boards.manage_rules',
      'boards.archive',
    ],
    expected: [
      { key: 'boards.create', reach: null },
      { key: 'boards.edit_settings', reach: 'all' },
      { key: 'boards.edit_stages', reach: 'all' },
      { key: 'boards.manage_members', reach: 'all' },
      { key: 'boards.manage_rules', reach: 'all' },
      { key: 'boards.archive', reach: 'all' },
    ],
  },
  {
    row: 'some board switches on, some off: those on at todos, those off at os que administra',
    stored: ['boards.edit_stages', 'boards.manage_rules'],
    expected: [
      { key: 'boards.edit_settings', reach: 'administered' },
      { key: 'boards.edit_stages', reach: 'all' },
      { key: 'boards.manage_members', reach: 'administered' },
      { key: 'boards.manage_rules', reach: 'all' },
    ],
  },
  {
    row: 'every board switch off: the four board-admin lines at os que administra, archive off',
    stored: [],
    expected: [...ADMINISTERED_BOARD_LINES],
  },
  {
    row: 'work on own and edit others: Editar todas, Atribuir todos',
    stored: ['tasks.work_on_own', 'tasks.edit_others'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'tasks.edit', reach: 'all' },
      { key: 'tasks.assign', reach: 'all' },
    ],
  },
  {
    row: 'work on own only: Editar as próprias, Atribuir todos',
    stored: ['tasks.work_on_own'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'tasks.edit', reach: 'own' },
      { key: 'tasks.assign', reach: 'all' },
    ],
  },
  {
    row: 'edit others only: Editar todas, Atribuir todos',
    stored: ['tasks.edit_others'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'tasks.edit', reach: 'all' },
      { key: 'tasks.assign', reach: 'all' },
    ],
  },
  {
    row: 'neither, with create: Editar off, Atribuir todos',
    stored: ['tasks.create'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'tasks.create', reach: null },
      { key: 'tasks.assign', reach: 'all' },
    ],
  },
  {
    row: 'neither, without create: Editar and Atribuir off',
    stored: ['tasks.reopen'],
    expected: [...ADMINISTERED_BOARD_LINES, { key: 'tasks.reopen', reach: null }],
  },
  {
    row: 'delete: Excluir tarefas todas',
    stored: ['tasks.delete'],
    expected: [...ADMINISTERED_BOARD_LINES, { key: 'tasks.delete', reach: 'all' }],
  },
  {
    row: 'reopen and both moves: the same lines',
    stored: ['tasks.reopen', 'tasks.move_outside_membership', 'tasks.move_without_requirements'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'tasks.reopen', reach: null },
      { key: 'tasks.move_outside_membership', reach: null },
      { key: 'tasks.move_without_requirements', reach: null },
    ],
  },
  {
    row: 'time: adjusting others’ hours is dropped, seeing others’ hours reaches todas',
    stored: ['time.adjust_own', 'time.adjust_others', 'time.justify_days', 'time.see_others'],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'time.adjust_own', reach: null },
      { key: 'time.justify_days', reach: null },
      { key: 'time.see_others', reach: 'all' },
    ],
  },
  {
    row: 'people: edit and deactivate reach todas; edit also turns on Horários e calendário',
    stored: [
      'people.invite',
      'people.edit',
      'people.deactivate',
      'people.bind_profiles',
      'people.manage_profiles',
    ],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'people.invite', reach: null },
      { key: 'people.edit', reach: 'all' },
      { key: 'people.deactivate', reach: 'all' },
      { key: 'people.bind_profiles', reach: null },
      { key: 'people.manage_profiles', reach: null },
      { key: 'lists.schedules_and_calendar', reach: null },
    ],
  },
  {
    row: 'Horários e calendário without Editar pessoas is cleared; the other lists stay',
    stored: [
      'lists.task_types',
      'lists.tags',
      'lists.teams',
      'lists.clients_and_projects',
      'lists.justification_reasons',
      'lists.schedules_and_calendar',
    ],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'lists.task_types', reach: null },
      { key: 'lists.tags', reach: null },
      { key: 'lists.teams', reach: null },
      { key: 'lists.clients_and_projects', reach: null },
      { key: 'lists.justification_reasons', reach: null },
    ],
  },
  {
    row: 'reports and integrations stay; company rules are dropped',
    stored: [
      'reports.company',
      'reports.custom',
      'integrations.api_tokens',
      'integrations.webhooks',
      'automations.company_rules',
    ],
    expected: [
      ...ADMINISTERED_BOARD_LINES,
      { key: 'reports.company', reach: null },
      { key: 'reports.custom', reach: null },
      { key: 'integrations.api_tokens', reach: null },
      { key: 'integrations.webhooks', reach: null },
    ],
  },
];

describe('each row of the port table', () => {
  const converted = new Map<string, string>();

  beforeAll(async () => {
    for (const { row, stored } of portTable) converted.set(row, await oldProfile(stored));
    await convertProfilesOfEveryCompany(db, now);
  });

  test.each(portTable)('$row', async ({ row, expected }) => {
    const profileId = converted.get(row)!;
    expect(await storedGrants(profileId)).toEqual(expected);
    expect(await hasReaches(profileId)).toBe(true);
  });
});

// Before reaches, justifying a day asked Ajustar horas (`time.adjust_own`) and the switch Justificar
// dias did nothing. The conversion turns it on for exactly those who could justify a day.
describe('Justificar dias follows what Ajustar horas was', () => {
  const combinations: { stored: string[]; couldJustify: boolean }[] = [
    { stored: ['time.adjust_own', 'time.justify_days'], couldJustify: true },
    { stored: ['time.adjust_own'], couldJustify: true },
    { stored: ['time.justify_days'], couldJustify: false },
    { stored: [], couldJustify: false },
  ];

  test.each(combinations)(
    'stored $stored: justified a day before ($couldJustify) and does the same after',
    async ({ stored, couldJustify }) => {
      const profileId = await oldProfile(stored);
      const person = await createTestUser(db, admin);
      await db.update(users).set({ profileId }).where(eq(users.id, person.id));

      await convertProfilesOfEveryCompany(db, now);

      const day = { workedOn: '2026-12-09', reason: 'Consulta médica', details: '' };
      const justifying = executeCommand(db, { actor: userActor(person), now }, justifyDay, day);
      if (couldJustify) await expect(justifying).resolves.toMatchObject({ result: day });
      else {
        await expect(justifying).rejects.toMatchObject({
          code: 'forbidden',
          details: { permission: 'time.justify_days' },
        });
      }
      const keys = (await storedGrants(profileId)).map((grant) => grant.key);
      expect(keys.includes('time.justify_days')).toBe(couldJustify);
      expect(keys.includes('time.adjust_own')).toBe(stored.includes('time.adjust_own'));
    },
  );
});

test('a reach already stored is kept; a reach the key does not offer becomes its narrowest', async () => {
  const profileId = await oldProfile(['tasks.delete', 'people.edit'], {
    'tasks.delete': 'team',
    'people.edit': 'own',
  });

  await convertProfilesOfEveryCompany(db, now);

  expect(await storedGrants(profileId)).toEqual([
    ...ADMINISTERED_BOARD_LINES,
    { key: 'tasks.delete', reach: 'team' },
    { key: 'people.edit', reach: 'team' },
    { key: 'lists.schedules_and_calendar', reach: null },
  ]);
});

test('the built-in profiles are converted too; Administrador and read-only ones are not', async () => {
  const profiles = await db
    .select({ id: permissionProfiles.id, builtInRole: permissionProfiles.builtInRole })
    .from(permissionProfiles)
    .where(eq(permissionProfiles.companyId, companyId));
  const idOf = (role: string) => profiles.find((profile) => profile.builtInRole === role)!.id;
  const readOnlyId = await oldProfile([]);
  await db
    .update(permissionProfiles)
    .set({ isReadOnly: true })
    .where(eq(permissionProfiles.id, readOnlyId));
  // As stored before reaches: the built-in profiles not yet converted, no switch saying "todas".
  await db.update(permissionProfiles).set({ hasReaches: false });
  await db
    .update(permissionProfileGrants)
    .set({ reach: null })
    .where(eq(permissionProfileGrants.reach, 'all'));

  const { changedProfileIds: changed } = await convertProfilesOfEveryCompany(db, now);

  expect(await storedGrants(idOf('member'))).toEqual([
    ...ADMINISTERED_BOARD_LINES,
    { key: 'tasks.create', reach: null },
    { key: 'tasks.edit', reach: 'all' },
    { key: 'tasks.assign', reach: 'all' },
    { key: 'tasks.delete', reach: 'all' },
    { key: 'tasks.reopen', reach: null },
    { key: 'tasks.move_outside_membership', reach: null },
    { key: 'time.adjust_own', reach: null },
    { key: 'time.justify_days', reach: null },
  ]);
  expect(changed).toContain(idOf('member'));
  expect(changed).not.toContain(idOf('admin'));
  expect(changed).not.toContain(readOnlyId);
  expect(await storedGrants(idOf('admin'))).toEqual([]);
  expect(await storedGrants(readOnlyId)).toEqual([]);
  expect(await updatedEvents(idOf('admin'))).toEqual([]);
  expect(await updatedEvents(readOnlyId)).toEqual([]);
});

test('the event of an edit-others-only profile names what changed, by the system', async () => {
  const profileId = await oldProfile(['tasks.edit_others']);

  await convertProfilesOfEveryCompany(db, now);

  const [event] = await updatedEvents(profileId);
  expect(event).toMatchObject({ actorType: 'system', entityType: 'permission_profile' });
  expect(event?.payload).toEqual({
    reason: 'reach_conversion',
    before: { grants: ['tasks.edit_others'], reaches: {} },
    after: {
      grants: [
        'boards.edit_settings',
        'boards.edit_stages',
        'boards.manage_members',
        'boards.manage_rules',
        'tasks.edit',
        'tasks.assign',
      ],
      reaches: {
        'boards.edit_settings': 'administered',
        'boards.edit_stages': 'administered',
        'boards.manage_members': 'administered',
        'boards.manage_rules': 'administered',
        'tasks.edit': 'all',
        'tasks.assign': 'all',
      },
    },
  });
});

test('the two accepted changes are counted apart, each only for the profiles that take it', async () => {
  const onlyOthersTasks = await oldProfile(['tasks.edit_others']);
  const everyTask = await oldProfile(['tasks.work_on_own', 'tasks.edit_others']);
  const othersTime = await oldProfile(['time.adjust_others']);
  const othersTimeToo = await oldProfile(['tasks.work_on_own', 'time.adjust_others']);

  expect(await convertProfilesOfEveryCompany(db, now)).toEqual({
    changedProfileIds: [onlyOthersTasks, everyTask, othersTime, othersTimeToo].sort(),
    gainedOwnTasks: 1,
    lostAdjustingOthersTime: 2,
  });
});

test('a profile that needs no change is only marked converted, with no event', async () => {
  const profileId = await oldProfile(
    [
      'boards.edit_settings',
      'boards.edit_stages',
      'boards.manage_members',
      'boards.manage_rules',
      'lists.tags',
    ],
    {
      'boards.edit_settings': 'administered',
      'boards.edit_stages': 'administered',
      'boards.manage_members': 'administered',
      'boards.manage_rules': 'administered',
    },
  );

  const { changedProfileIds: changed } = await convertProfilesOfEveryCompany(db, now);

  expect(changed).not.toContain(profileId);
  expect(await hasReaches(profileId)).toBe(true);
  expect(await updatedEvents(profileId)).toEqual([]);
});

test('running it again changes nothing and writes no second event', async () => {
  const profileId = await oldProfile(['tasks.work_on_own', 'time.adjust_others']);
  const firstRun = await convertProfilesOfEveryCompany(db, now);
  expect(firstRun.changedProfileIds).toContain(profileId);
  const afterFirstRun = await storedGrants(profileId);

  expect(await convertProfilesOfEveryCompany(db, now)).toEqual({
    changedProfileIds: [],
    gainedOwnTasks: 0,
    lostAdjustingOthersTime: 0,
  });

  expect(await storedGrants(profileId)).toEqual(afterFirstRun);
  expect(await updatedEvents(profileId)).toHaveLength(1);
});

test('a converted profile that later loses its board-admin lines is never given them back', async () => {
  const profileId = await oldProfile(['lists.tags']);
  await convertProfilesOfEveryCompany(db, now);
  await db
    .delete(permissionProfileGrants)
    .where(
      and(
        eq(permissionProfileGrants.profileId, profileId),
        eq(permissionProfileGrants.reach, 'administered'),
      ),
    );

  await convertProfilesOfEveryCompany(db, now);

  expect(await storedGrants(profileId)).toEqual([{ key: 'lists.tags', reach: null }]);
});

// The API stops when the conversion fails, and runs it again at its next start: each company is its
// own transaction, so the one that failed is left whole, as it was.
describe('a failure in the second company', () => {
  let ownDb: Db;
  let dropOwnDb: () => Promise<void>;
  let firstProfiles: string[];
  let secondProfiles: string[];
  const untouched = { hasReaches: false, isStoredOldWay: true, events: 0 };
  const converted = { hasReaches: true, isStoredOldWay: false, events: 1 };

  /** Two profiles of the company stored the way they were before reaches, in id order. */
  async function twoOldProfiles(company: string): Promise<string[]> {
    const ids = [newId(), newId()].sort();
    for (const id of ids) {
      await ownDb.insert(permissionProfiles).values({
        id,
        companyId: company,
        name: `Perfil ${id}`,
        description: '',
        createdAt: now,
        updatedAt: now,
      });
      await ownDb.insert(permissionProfileGrants).values({
        profileId: id,
        companyId: company,
        permissionKey: 'tasks.edit_others',
        createdAt: now,
      });
    }
    return ids;
  }

  async function stateOf(profileId: string) {
    const [profile] = await ownDb
      .select({ hasReaches: permissionProfiles.hasReaches })
      .from(permissionProfiles)
      .where(eq(permissionProfiles.id, profileId));
    const grants = await ownDb
      .select({ key: permissionProfileGrants.permissionKey })
      .from(permissionProfileGrants)
      .where(eq(permissionProfileGrants.profileId, profileId));
    const written = await ownDb.select().from(events).where(eq(events.entityId, profileId));
    return {
      hasReaches: profile!.hasReaches,
      isStoredOldWay: grants.some((grant) => grant.key === 'tasks.edit_others'),
      events: written.length,
    };
  }
  const statesOf = (profileIds: string[]) => Promise.all(profileIds.map(stateOf));

  beforeAll(async () => {
    ({ db: ownDb, drop: dropOwnDb } = await createTestDb());
    const first = await seedCompany(ownDb, { name: 'Primeira' });
    const second = await seedCompany(ownDb, { name: 'Segunda' });
    firstProfiles = await twoOldProfiles(first.company.id);
    secondProfiles = await twoOldProfiles(second.company.id);
  });

  afterAll(async () => {
    await dropOwnDb?.();
  });

  test('the first stays converted, the second is untouched, and the next run finishes it', async () => {
    // The database refuses the second company's last profile, once its first one was written.
    await ownDb.execute(sql`
      CREATE FUNCTION refuse_profile() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no space left'; END $$`);
    await ownDb.execute(
      sql.raw(`
        CREATE TRIGGER refuse_profile BEFORE UPDATE ON permission_profiles
        FOR EACH ROW WHEN (NEW.id = '${secondProfiles.at(-1)}')
        EXECUTE FUNCTION refuse_profile()`),
    );

    await expect(convertProfilesOfEveryCompany(ownDb, now)).rejects.toThrow();

    expect(await statesOf(firstProfiles)).toEqual([converted, converted]);
    expect(await statesOf(secondProfiles)).toEqual([untouched, untouched]);

    await ownDb.execute(sql`DROP TRIGGER refuse_profile ON permission_profiles`);
    const { changedProfileIds } = await convertProfilesOfEveryCompany(ownDb, now);

    expect(changedProfileIds).toEqual(secondProfiles);
    expect(await statesOf(firstProfiles)).toEqual([converted, converted]);
    expect(await statesOf(secondProfiles)).toEqual([converted, converted]);
  });
});
