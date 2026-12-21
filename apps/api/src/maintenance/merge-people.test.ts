// Merging a duplicate person into the one who stays (owner, 2026-12-21: the Runrun.it import made
// "Pedro Pichioli Neto" from an old account of the same person as "Pichioli"). Everything the
// duplicate did or was part of moves to the person who stays; where both were already in the same
// place, one row is kept; the duplicate is removed, with a `user.merged` event in its history.
import {
  boardMembers,
  events,
  externalRefs,
  sessions,
  taskComments,
  teamMembers,
  teams,
  timeEntries,
  users,
  type Db,
} from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { createBoard } from '../commands/boards.js';
import { createTask } from '../commands/tasks.js';
import {
  as,
  createTestProject,
  createTestUser,
  seedCompany,
  type TestUser,
} from '../test/helpers.js';
import { mergePeople, previewMerge } from './merge-people.js';
import { systemActor } from '../commands/companies.js';

let db: Db;
let drop: () => Promise<void>;
let admin: TestUser;
let companyId: string;
let kept: TestUser;
let duplicate: TestUser;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
  kept = await createTestUser(db, admin, { name: 'Pichioli', username: 'pedro' });
  duplicate = await createTestUser(db, admin, {
    name: 'Pedro Pichioli Neto',
    username: 'pedro.pichioli',
    isActive: false,
  });
});

afterEach(async () => {
  await drop();
});

const system = () => ({ actor: systemActor(companyId), now: new Date() });

function merge(duplicateId = duplicate.id, keptId = kept.id) {
  return executeCommand(db, system(), mergePeople, { duplicateId, keptId });
}

/** A board both are members of, one only the duplicate is in, and a task on the first. */
async function boardsAndTask() {
  const { result: shared } = await executeCommand(db, as(admin), createBoard, { name: 'Shared' });
  const { result: only } = await executeCommand(db, as(admin), createBoard, { name: 'Only' });
  await db.insert(boardMembers).values([
    { boardId: shared.board.id, userId: kept.id, companyId },
    { boardId: shared.board.id, userId: duplicate.id, companyId },
    { boardId: only.board.id, userId: duplicate.id, companyId },
  ]);
  const { result: task } = await executeCommand(db, as(admin), createTask, {
    boardId: shared.board.id,
    projectId: await createTestProject(db, admin),
    title: 'Especificar',
  });
  return { sharedBoardId: shared.board.id, onlyBoardId: only.board.id, taskId: task.id };
}

test('what the duplicate wrote and where it was a member moves to the person who stays', async () => {
  const { sharedBoardId, onlyBoardId, taskId } = await boardsAndTask();
  const commentId = newId();
  await db.insert(taskComments).values({
    id: commentId,
    companyId,
    taskId,
    authorId: duplicate.id,
    mentions: [],
    body: 'Comentário de 2023',
  });

  await merge();

  const [comment] = await db.select().from(taskComments).where(eq(taskComments.id, commentId));
  expect(comment!.authorId).toBe(kept.id);
  const memberships = await db
    .select({ boardId: boardMembers.boardId })
    .from(boardMembers)
    .where(eq(boardMembers.userId, kept.id));
  expect(memberships.map((row) => row.boardId).sort()).toEqual([onlyBoardId, sharedBoardId].sort());
});

test('where both were in the same place, one row is kept, the one of the person who stays', async () => {
  const teamId = newId();
  await db.insert(teams).values({ id: teamId, companyId, name: 'Especificação' });
  await db.insert(teamMembers).values([
    { teamId, userId: kept.id, companyId, isManager: true },
    { teamId, userId: duplicate.id, companyId, isManager: false },
  ]);

  await merge();

  const members = await db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId));
  expect(members).toEqual([expect.objectContaining({ userId: kept.id, isManager: true })]);
});

test('the duplicate is removed, and its Runrun.it account now points at the person who stays', async () => {
  await db.insert(externalRefs).values({
    id: newId(),
    companyId,
    source: 'runrunit',
    entityType: 'user',
    externalId: 'pedro-pichioli',
    internalId: duplicate.id,
  });

  await merge();

  expect(await db.select().from(users).where(eq(users.id, duplicate.id))).toEqual([]);
  const [reference] = await db
    .select()
    .from(externalRefs)
    .where(eq(externalRefs.externalId, 'pedro-pichioli'));
  expect(reference!.internalId).toBe(kept.id);
});

test('the history says who was merged into whom, and what moved', async () => {
  await boardsAndTask();

  await merge();

  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.type, 'user.merged'), eq(events.entityId, duplicate.id)));
  expect(event!.payload).toEqual({
    before: { username: 'pedro.pichioli', name: 'Pedro Pichioli Neto' },
    keptId: kept.id,
    moved: { 'board_members.user_id': 1 },
    alreadyThere: { 'board_members.user_id': 1 },
  });
});

test('the preview counts, without changing anything, the rows that point at the duplicate', async () => {
  await boardsAndTask();

  const preview = await previewMerge(db, duplicate.id);

  expect(preview).toEqual({ 'board_members.user_id': 2 });
  expect(await db.select().from(users).where(eq(users.id, duplicate.id))).toHaveLength(1);
});

test('the duplicate’s old sign-ins are ended, never handed to the person who stays', async () => {
  await db.insert(sessions).values({
    id: newId(),
    companyId,
    userId: duplicate.id,
    tokenHash: 'a'.repeat(64),
    expiresAt: new Date(Date.now() + 86_400_000),
  });

  await merge();

  expect(await db.select().from(sessions).where(eq(sessions.userId, kept.id))).toEqual([]);
});

describe('refused, with nothing changed', () => {
  test('a person merged into themselves', async () => {
    await expect(merge(kept.id, kept.id)).rejects.toMatchObject({ code: 'merge_same_person' });
  });

  test('a duplicate that is still active: someone may be using it', async () => {
    await db.update(users).set({ isActive: true }).where(eq(users.id, duplicate.id));

    await expect(merge()).rejects.toMatchObject({ code: 'merge_duplicate_active' });
  });

  test('a duplicate whose timer is still running', async () => {
    const { taskId } = await boardsAndTask();
    await db.insert(timeEntries).values({
      id: newId(),
      companyId,
      taskId,
      userId: duplicate.id,
      source: 'timer',
      startedAt: new Date(),
      workedOn: '2026-12-21',
      durationSeconds: 0,
    });

    await expect(merge()).rejects.toMatchObject({ code: 'merge_duplicate_running' });
  });

  test('a person of another company', async () => {
    const other = await seedCompany(db, { name: 'Outra' });

    await expect(merge(duplicate.id, other.admin.id)).rejects.toMatchObject({
      code: 'merge_person_not_found',
    });
    expect(await db.select().from(users).where(eq(users.id, duplicate.id))).toHaveLength(1);
  });
});
