// A sprint as the Runrun.it import leaves it, for sprint-charts.spec.ts: every task's
// `task.imported` event written on one day (today, when the "import" ran), while Runrun.it's own
// dates on the rows (created, started, closed) spread over the ten days before. Sprint 161 on the
// imported dev database looked like this, and its charts sat flat and then jumped on the import
// day. Nothing in Runrun.it gives a board sprint dates, so the board has none.
//
// The tasks and their events go straight into the tables, as the importer writes them: there is
// no API to import through. Their numbers start far above the other specs' and the big board's.
import type { TestUser } from '@rr/api/src/test/helpers.js';
import { events, tasks, type Db } from '@rr/db';
import { newId, positionBetween } from '@rr/shared';

type Call = (method: 'POST' | 'GET', url: string, payload?: unknown) => Promise<{ id: string }>;

export type ImportedSprintSeed = { boardId: string; boardName: string; taskCount: number };

const DAY_MS = 86_400_000;
const FIRST_NUMBER = 800_000;

/** Days before today: created, work started, closed (null: still open, in Trabalhando). */
const TASK_DAYS: [created: number, started: number, closed: number | null][] = [
  [10, 10, 9],
  [10, 9, 8],
  [10, 9, 7],
  [10, 8, 6],
  [9, 7, 5],
  [9, 6, 4],
  [8, 5, 3],
  [8, 4, 2],
  [7, 3, 1],
  [6, 2, null],
];

export async function seedImportedSprint(
  db: Db,
  admin: TestUser,
  call: Call,
): Promise<ImportedSprintSeed> {
  const boardName = 'Sprint importado';
  const board = await call('POST', '/api/v1/boards', { name: boardName });
  const stage = (name: string, timeBehaviour: string) =>
    call('POST', `/api/v1/boards/${board.id}/stages`, { name, timeBehaviour });
  const working = await stage('Trabalhando', 'counting');
  const delivered = await stage('Entregue', 'done');

  const importedAt = new Date();
  const daysAgo = (days: number) => new Date(importedAt.getTime() - days * DAY_MS);
  let position: string | null = null;
  for (const [index, [created, started, closed]] of TASK_DAYS.entries()) {
    const id = newId();
    const number = FIRST_NUMBER + index;
    const stageId = closed === null ? working.id : delivered.id;
    const createdAt = daysAgo(created);
    position = positionBetween(position, null);
    await db.insert(tasks).values({
      id,
      companyId: admin.companyId,
      number,
      title: `Importada ${number}`,
      boardId: board.id,
      stageId,
      position,
      isClosed: closed !== null,
      estimateMinutes: 60,
      // As migration 0025 left the tasks imported before it: in their column since creation.
      enteredStageAt: createdAt,
      runrunitStartedAt: daysAgo(started),
      runrunitClosedAt: closed === null ? null : daysAgo(closed),
      createdAt,
      updatedAt: importedAt,
    });
    await db.insert(events).values({
      id: newId(),
      companyId: admin.companyId,
      type: 'task.imported',
      entityType: 'task',
      entityId: id,
      actorType: 'importer',
      actorId: 'runrunit',
      payload: {
        source: 'runrunit',
        externalId: String(number),
        before: null,
        after: {
          boardId: board.id,
          stageId,
          estimateMinutes: 60,
          number,
          createdAt: createdAt.toISOString(),
        },
      },
      occurredAt: importedAt,
    });
  }
  return { boardId: board.id, boardName, taskCount: TASK_DAYS.length };
}
