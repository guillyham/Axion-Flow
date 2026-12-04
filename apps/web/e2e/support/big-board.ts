// A board the size of a real sprint, for the board and Eu load tests (board-load.regression.spec.ts):
// about 2,000 tasks, 1,800 of them delivered or aborted and 200 open, all assigned to one person
// who sees only this board. Sprint 161 on the imported dev database has 1,888 tasks, 1,808 of them
// delivered; loading every one of them made the board slow.
//
// The tasks go straight into the tables: 2,000 commands would take minutes, and nothing here
// tests the commands. Their numbers start far above the ones the other specs create, so the
// company's task counter never hands one of them out again.
import { createTestUser, type TestUser } from '@rr/api/src/test/helpers.js';
import { taskAssignees, tasks, type Db } from '@rr/db';
import { newId, positionBetween } from '@rr/shared';
import { BIG_BOARD } from './big-board-size.js';

type Call = (method: 'POST' | 'GET', url: string, payload?: unknown) => Promise<{ id: string }>;

export type BigBoardSeed = {
  boardId: string;
  boardName: string;
  person: { username: string; password: string; name: string };
};

/** `count` position keys in order, as a stage that received them one after the other has. */
function positionKeys(count: number): string[] {
  const keys: string[] = [];
  let last: string | null = null;
  for (let index = 0; index < count; index++) {
    last = positionBetween(last, null);
    keys.push(last);
  }
  return keys;
}

export async function seedBigBoard(db: Db, admin: TestUser, call: Call): Promise<BigBoardSeed> {
  const person = await createTestUser(db, admin, { role: 'member', name: 'Paula Paginada' });
  const board = await call('POST', '/api/v1/boards', { name: BIG_BOARD.name });
  const stage = (name: string, timeBehaviour: string, isAborted = false) =>
    call('POST', `/api/v1/boards/${board.id}/stages`, { name, timeBehaviour, isAborted });
  const working = await stage('Trabalhando', 'counting');
  await stage('Pausada', 'paused');
  const delivered = await stage('Entregue', 'done');
  const aborted = await stage('Abortada', 'done', true);
  await call('POST', `/api/v1/boards/${board.id}/members`, { userId: person.id });

  const groups = [
    { stageId: working.id, count: BIG_BOARD.openTasks, title: 'Aberta' },
    { stageId: delivered.id, count: BIG_BOARD.deliveredTasks, title: 'Entregue' },
    { stageId: aborted.id, count: BIG_BOARD.abortedTasks, title: 'Abortada' },
  ];
  // One minute apart, oldest first, so "newest delivered first" has a clear answer.
  const start = Date.UTC(2026, 9, 1, 12, 0, 0);
  let number: number = BIG_BOARD.firstNumber;
  const rows: (typeof tasks.$inferInsert)[] = [];
  for (const group of groups) {
    const positions = positionKeys(group.count);
    for (let index = 0; index < group.count; index++) {
      const at = new Date(start + (number - BIG_BOARD.firstNumber) * 60_000);
      rows.push({
        id: newId(),
        companyId: admin.companyId,
        number,
        title: `${group.title} ${number}`,
        boardId: board.id,
        stageId: group.stageId,
        position: positions[index]!,
        createdBy: person.id,
        createdAt: at,
        updatedAt: at,
      });
      number++;
    }
  }
  for (let from = 0; from < rows.length; from += 500) {
    const chunk = rows.slice(from, from + 500);
    await db.insert(tasks).values(chunk);
    await db
      .insert(taskAssignees)
      .values(chunk.map((row) => ({ taskId: row.id!, userId: person.id, position: 0 })));
  }
  return {
    boardId: board.id,
    boardName: BIG_BOARD.name,
    person: { username: person.username, password: person.password, name: person.name },
  };
}
