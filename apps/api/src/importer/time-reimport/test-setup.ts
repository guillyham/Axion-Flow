// Test-only helpers for `pnpm time:reimport`: a company with a task linked to Runrun.it, and time
// entries of each source written as they would be found. Synthetic data only.
import { externalRefs, timeEntries, type Db } from '@rr/db';
import { newId } from '@rr/shared';
import { executeCommand } from '../../commands/bus.js';
import { createBoard } from '../../commands/boards.js';
import { createTask } from '../../commands/tasks.js';
import { as, createTestProject, type TestUser } from '../../test/helpers.js';

/** A task on a new board, linked to Runrun.it task `runrunitId`. Returns our id. */
export async function seedImportedTask(
  db: Db,
  admin: TestUser,
  runrunitId: number,
): Promise<string> {
  const { result } = await executeCommand(db, as(admin), createBoard, {
    name: `Quadro ${runrunitId}`,
  });
  const { result: task } = await executeCommand(db, as(admin), createTask, {
    boardId: result.board.id,
    projectId: await createTestProject(db, admin),
    title: `Tarefa ${runrunitId}`,
  });
  await linkToRunrunit(db, admin.companyId, 'task', String(runrunitId), task.id);
  return task.id;
}

export async function linkToRunrunit(
  db: Db,
  companyId: string,
  entityType: string,
  externalId: string,
  internalId: string,
): Promise<void> {
  const now = new Date();
  await db.insert(externalRefs).values({
    id: newId(),
    companyId,
    source: 'runrunit',
    entityType,
    externalId,
    internalId,
    createdAt: now,
    updatedAt: now,
  });
}

export type SeededEntry = {
  taskId: string;
  userId: string;
  source: 'timer' | 'manual' | 'imported';
  workedOn: string;
  durationSeconds: number;
  startedAt?: Date | null;
  endedAt?: Date | null;
  note?: string | null;
};

/** A time entry as found in the database, written straight (setup, not the thing tested). */
export async function seedEntry(db: Db, companyId: string, entry: SeededEntry): Promise<string> {
  const id = newId();
  await db.insert(timeEntries).values({
    id,
    companyId,
    taskId: entry.taskId,
    userId: entry.userId,
    source: entry.source,
    workedOn: entry.workedOn,
    durationSeconds: entry.durationSeconds,
    startedAt: entry.startedAt ?? null,
    endedAt: entry.endedAt ?? null,
    note: entry.note ?? null,
  });
  return id;
}
