// Who a task or a person is to the actor (permission reach, "Equipe = people"): their own, their
// team's (someone sharing at least one team with them), or someone else's. The reaches of Editar,
// Atribuir and Excluir tarefas and of the people switches are decided on this answer.
import { permissionProfileGrants, tasks, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { eq } from 'drizzle-orm';
import { countQueries } from '../test/count-queries.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { actorFor, createTestUser, type TestUser } from '../test/helpers.js';
import { addBoardMember } from './boards.js';
import { systemActor } from './companies.js';
import { personRelation, taskRelation, taskRelations } from './reach.js';
import { assertMayAssign, createTask } from './tasks.js';
import { addTeamMember, createTeam } from './teams.js';

let db: Db;
let drop: () => Promise<void>;
let world: TaskWorld;
/** The person asking: in the team Produto with `teammate`. */
let actor: TestUser;
let teammate: TestUser;
/** In another team, Vendas: no team shared with `actor`. */
let stranger: TestUser;
/** In no team at all. */
let loner: TestUser;
/** The team of `actor` and `teammate`. */
let produtoId: string;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  world = await createTaskWorld(db);
  actor = world.member;
  teammate = await createTestUser(db, world.admin, { name: 'Colega de equipe' });
  stranger = await createTestUser(db, world.admin, { name: 'De outra equipe' });
  loner = await createTestUser(db, world.admin, { name: 'Sem equipe' });
  for (const person of [teammate, stranger, loner]) {
    await world.run(addBoardMember, { boardId: world.boardId, userId: person.id });
  }
  const produto = await world.run(createTeam, { name: 'Produto' });
  produtoId = produto.id;
  const vendas = await world.run(createTeam, { name: 'Vendas' });
  await world.run(addTeamMember, { teamId: produto.id, userId: actor.id });
  await world.run(addTeamMember, { teamId: produto.id, userId: teammate.id });
  await world.run(addTeamMember, { teamId: vendas.id, userId: stranger.id });
});

afterAll(async () => {
  await drop();
});

/** A task created by `creator` (the admin by default) with these people assigned. */
async function taskBy(creator: TestUser, assignees: TestUser[] = []) {
  const created = await world.run(
    createTask,
    {
      boardId: world.boardId,
      projectId: world.projectId,
      title: 'Tarefa',
      assigneeIds: assignees.map((person) => person.id),
    },
    creator,
  );
  return { id: created.id, createdBy: created.createdBy };
}

describe('taskRelation', () => {
  test('a task the actor created is its own', async () => {
    const task = await taskBy(actor);
    expect(await taskRelation(db, actorFor(actor), task)).toBe('own');
  });

  test('a task the actor is assigned to is its own, whoever created it', async () => {
    const task = await taskBy(world.admin, [actor]);
    expect(await taskRelation(db, actorFor(actor), task)).toBe('own');
  });

  test('a task with a teammate assigned is the team’s', async () => {
    const task = await taskBy(world.admin, [teammate]);
    expect(await taskRelation(db, actorFor(actor), task)).toBe('team');
  });

  test('a task a teammate created is the team’s', async () => {
    const task = await taskBy(teammate);
    expect(await taskRelation(db, actorFor(actor), task)).toBe('team');
  });

  test('a task created and worked on by people of another team is someone else’s', async () => {
    const task = await taskBy(world.admin, [stranger]);
    expect(await taskRelation(db, actorFor(actor), task)).toBe('other');
  });

  // Review Focus 1: an empty team must not mean "no filter".
  test('for someone in no team, their own task is own and a colleague’s is someone else’s', async () => {
    const own = await taskBy(loner);
    const colleagues = await taskBy(world.admin, [teammate]);
    expect(await taskRelation(db, actorFor(loner), own)).toBe('own');
    expect(await taskRelation(db, actorFor(loner), colleagues)).toBe('other');
  });

  // Review Focus 2: an imported task with no creator and nobody assigned.
  test('a task with no creator and nobody assigned is someone else’s', async () => {
    const task = await taskBy(world.admin);
    await db.update(tasks).set({ createdBy: null }).where(eq(tasks.id, task.id));
    expect(await taskRelation(db, actorFor(actor), { id: task.id, createdBy: null })).toBe('other');
  });

  test('our own code has no team and no task of its own', async () => {
    const task = await taskBy(world.admin);
    expect(await taskRelation(db, systemActor(world.admin.companyId), task)).toBe('other');
  });
});

describe('taskRelations', () => {
  test('answers for every task in one go', async () => {
    const own = await taskBy(world.admin, [actor]);
    const team = await taskBy(world.admin, [teammate, stranger]);
    const other = await taskBy(stranger);
    const relations = await taskRelations(db, actorFor(actor), [own, team, other]);
    expect(Object.fromEntries(relations)).toEqual({
      [own.id]: 'own',
      [team.id]: 'team',
      [other.id]: 'other',
    });
  });

  test('no tasks, no answers', async () => {
    expect((await taskRelations(db, actorFor(actor), [])).size).toBe(0);
  });
});

describe('personRelation', () => {
  test('oneself, a teammate, someone of another team', async () => {
    const asked = actorFor(actor);
    expect(await personRelation(db, asked, actor.id)).toBe('own');
    expect(await personRelation(db, asked, teammate.id)).toBe('team');
    expect(await personRelation(db, asked, stranger.id)).toBe('other');
  });

  test('for someone in no team, only they are of their team', async () => {
    expect(await personRelation(db, actorFor(loner), loner.id)).toBe('own');
    expect(await personRelation(db, actorFor(loner), actor.id)).toBe('other');
  });
});

describe('assertMayAssign at sua equipe', () => {
  beforeAll(async () => {
    await db
      .update(permissionProfileGrants)
      .set({ reach: 'team' })
      .where(eq(permissionProfileGrants.permissionKey, 'tasks.assign'));
  });

  test('asks the same queries for one person as for many', async () => {
    const colleagues: TestUser[] = [];
    for (let index = 0; index < 6; index++) {
      const colleague = await createTestUser(db, world.admin, { name: `Colega ${index}` });
      await world.run(addTeamMember, { teamId: produtoId, userId: colleague.id });
      colleagues.push(colleague);
    }
    const costOf = (people: TestUser[]) =>
      countQueries(db, () =>
        assertMayAssign(
          db,
          actorFor(actor),
          people.map((person) => person.id),
        ),
      );

    const forOne = await costOf([teammate]);

    expect(forOne).toBeGreaterThan(0);
    expect(await costOf([teammate, ...colleagues])).toBe(forOne);
  });

  test('one person beyond the reach among many refuses them all, with the reach', async () => {
    const people = [actor.id, teammate.id, stranger.id];

    await expect(assertMayAssign(db, actorFor(actor), people)).rejects.toMatchObject({
      status: 403,
      details: { permission: 'tasks.assign', reach: 'team' },
    });
  });
});
