// Project visibility (Configurações › Visibilidade): a project "Visível para todos" is seen by
// everyone who sees clients and projects; one "Apenas usuários selecionados" only by the people
// and teams chosen for it and by those who manage projects. Guests never see projects, chosen or
// not. Raw inserts on purpose, like visibility.test.ts: this file tests the policy itself.
import { AppError, newId, type Actor } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from './client.js';
import {
  clients,
  companies,
  permissionProfileGrants,
  permissionProfiles,
  projects,
  projectViewers,
  projectViewerTeams,
  teamMembers,
  teams,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';
import { assertCanSee, canSee, visibleProjectIds } from './visibility.js';

let db: Db;
let drop: () => Promise<void>;

type Role = NonNullable<Actor['role']>;

const companyId = newId();
const otherCompanyId = newId();
const project = { open: newId(), restricted: newId(), otherCompany: newId() };

const actors = {} as Record<
  | 'admin'
  | 'manager'
  | 'managerWithoutSwitch'
  | 'member'
  | 'memberWithSwitch'
  | 'chosenMember'
  | 'memberOfChosenTeam'
  | 'memberOfOtherTeam'
  | 'chosenGuest'
  | 'guestInChosenTeam'
  | 'adminOfOtherCompany'
  | 'system',
  Actor
>;

async function addUser(role: Role, profileId?: string, company = companyId): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    companyId: company,
    username: id.toLowerCase(),
    name: `Pessoa ${role}`,
    role,
    profileId: profileId ?? (await builtInProfileIdFor(db, company, role)),
  });
  return { kind: 'user', id, companyId: company, userId: id, role };
}

/** A profile of our own with only the given switches on. */
async function addProfile(name: string, grants: string[]): Promise<string> {
  const id = newId();
  await db.insert(permissionProfiles).values({ id, companyId, name });
  for (const permissionKey of grants) {
    await db.insert(permissionProfileGrants).values({ profileId: id, companyId, permissionKey });
  }
  return id;
}

async function addTeam(name: string, members: Actor[]): Promise<string> {
  const teamId = newId();
  await db.insert(teams).values({ id: teamId, companyId, name });
  for (const member of members) {
    await db.insert(teamMembers).values({ teamId, userId: member.id, companyId });
  }
  return teamId;
}

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  await db.insert(companies).values([
    { id: companyId, name: 'Empresa A', timezone: 'America/Sao_Paulo' },
    { id: otherCompanyId, name: 'Empresa B', timezone: 'America/Sao_Paulo' },
  ]);

  actors.admin = await addUser('admin');
  actors.manager = await addUser('manager');
  actors.managerWithoutSwitch = await addUser('manager', await addProfile('Gestor sem', []));
  actors.member = await addUser('member');
  actors.memberWithSwitch = await addUser(
    'member',
    await addProfile('Membro com', ['lists.clients_and_projects']),
  );
  actors.chosenMember = await addUser('member');
  actors.memberOfChosenTeam = await addUser('member');
  actors.memberOfOtherTeam = await addUser('member');
  actors.chosenGuest = await addUser('guest');
  actors.guestInChosenTeam = await addUser('guest');
  actors.adminOfOtherCompany = await addUser('admin', undefined, otherCompanyId);
  actors.system = { kind: 'system', id: 'system', companyId, userId: null, role: null };

  const chosenTeam = await addTeam('Escolhida', [
    actors.memberOfChosenTeam,
    actors.guestInChosenTeam,
  ]);
  await addTeam('Outra', [actors.memberOfOtherTeam]);

  const clientId = newId();
  const otherClientId = newId();
  await db.insert(clients).values([
    { id: clientId, companyId, name: 'Cliente' },
    { id: otherClientId, companyId: otherCompanyId, name: 'Cliente B' },
  ]);
  await db.insert(projects).values([
    { id: project.open, companyId, clientId, name: 'Aberto' },
    { id: project.restricted, companyId, clientId, name: 'Restrito', isVisibleToEveryone: false },
    {
      id: project.otherCompany,
      companyId: otherCompanyId,
      clientId: otherClientId,
      name: 'Restrito B',
      isVisibleToEveryone: false,
    },
  ]);
  await db.insert(projectViewers).values([
    { projectId: project.restricted, userId: actors.chosenMember.id, companyId },
    { projectId: project.restricted, userId: actors.chosenGuest.id, companyId },
  ]);
  await db
    .insert(projectViewerTeams)
    .values({ projectId: project.restricted, teamId: chosenTeam, companyId });
});

afterAll(async () => {
  await drop?.();
});

type ActorName = keyof typeof actors;

/** Who sees each project of company A. */
const cases: { who: ActorName; open: boolean; restricted: boolean }[] = [
  { who: 'admin', open: true, restricted: true },
  // The built-in Gestor profile has "Clientes e projetos": managers manage projects.
  { who: 'manager', open: true, restricted: true },
  // It is the switch that counts, not the role.
  { who: 'managerWithoutSwitch', open: true, restricted: false },
  { who: 'member', open: true, restricted: false },
  { who: 'memberWithSwitch', open: true, restricted: true },
  { who: 'chosenMember', open: true, restricted: true },
  { who: 'memberOfChosenTeam', open: true, restricted: true },
  { who: 'memberOfOtherTeam', open: true, restricted: false },
  // Guests see no project at all, even one they were chosen for.
  { who: 'chosenGuest', open: false, restricted: false },
  { who: 'guestInChosenTeam', open: false, restricted: false },
  { who: 'adminOfOtherCompany', open: false, restricted: false },
  { who: 'system', open: true, restricted: true },
];

describe('a project only for chosen people', () => {
  test.each(cases)('$who sees the open one: $open, the restricted one: $restricted', async (c) => {
    const actor = actors[c.who];

    expect(await canSee('project', db, actor, project.open)).toBe(c.open);
    expect(await canSee('project', db, actor, project.restricted)).toBe(c.restricted);
  });

  test.each(cases)('$who: visibleProjectIds lists the same projects of company A', async (c) => {
    const rows = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          inArray(projects.id, visibleProjectIds(db, actors[c.who])),
        ),
      );

    const expected = [
      ...(c.open ? [project.open] : []),
      ...(c.restricted ? [project.restricted] : []),
    ];
    expect(rows.map((row) => row.id).sort()).toEqual(expected.sort());
  });

  test('a hidden project is not_found 404, never forbidden', async () => {
    const hidden = assertCanSee('project', db, actors.member, project.restricted);

    await expect(hidden).rejects.toThrow(AppError);
    await expect(hidden).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });

  test('a person or team chosen for a project of another company gives nothing', async () => {
    await db.insert(projectViewers).values({
      projectId: project.otherCompany,
      userId: actors.member.id,
      companyId: otherCompanyId,
    });

    expect(await canSee('project', db, actors.member, project.otherCompany)).toBe(false);
  });
});
