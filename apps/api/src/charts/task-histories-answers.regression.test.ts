// Regression (owner report 2026-12-10, docs/reports/2026-12-10-sprint-screens-load.md): the
// sprint charts read each task's whole history with every payload, description autosaves
// included (each carries the whole description twice), and a 4,000-task sprint's read took most
// of its time there. They now read only the events that change what the charts draw, without the
// descriptions. The histories they build must not change, so this keeps the read as it was
// (every event of the chart types, whole payloads) and compares both on a board whose tasks went
// through everything a history can hold: created, moved, re-estimated, renamed, descriptions saved
// again and again, deleted, moved to another board, and imported from Runrun.it, re-imported
// before and after a first change made here.
import { events, tasks, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBoard } from '../commands/boards.js';
import { deleteTask } from '../commands/task-delete.js';
import { moveTask, updateTask } from '../commands/tasks.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { changesFromEvents, type HistoryEvent } from './history-from-events.js';
import { boardTaskHistories } from './task-histories.js';

let db: Db;
let drop: () => Promise<void>;
let world: TaskWorld;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  world = await createTaskWorld(db);
});

afterAll(async () => {
  await drop();
});

/** The histories as they were read before: every chart event of every task, whole payloads. */
/** Histories in task id order, to compare two reads that each return them in any order. */
function byTask<History extends { taskId: string }>(histories: History[]): History[] {
  return [...histories].sort((first, second) => first.taskId.localeCompare(second.taskId));
}

async function plainHistories(boardId: string, boardStageIds: Set<string>) {
  const rows = await db.select().from(tasks).where(eq(tasks.boardId, boardId));
  const placementEvents = await db
    .select({ entityId: events.entityId, type: events.type, payload: events.payload })
    .from(events)
    .where(eq(events.entityType, 'task'));
  const everOnBoard = placementEvents
    .filter((event) => {
      const payload = event.payload as Record<string, Record<string, unknown> | string | null>;
      const side = (key: string) => (payload[key] as Record<string, unknown> | null)?.boardId;
      if (event.type === 'task.created' || event.type === 'task.imported')
        return side('after') === boardId || side('before') === boardId;
      if (event.type === 'task.moved')
        return payload.toBoardId === boardId || payload.fromBoardId === boardId;
      if (event.type === 'task.deleted') return payload.boardId === boardId;
      return false;
    })
    .map((event) => event.entityId);
  const taskIds = [...new Set([...rows.map((row) => row.id), ...everOnBoard])];
  const allEvents = await db
    .select()
    .from(events)
    .where(
      and(
        inArray(events.entityId, taskIds),
        eq(events.entityType, 'task'),
        inArray(events.type, [
          'task.created',
          'task.imported',
          'task.moved',
          'task.updated',
          'task.deleted',
        ]),
      ),
    )
    .orderBy(asc(events.seq));
  const onBoard = (stageId: string | undefined) =>
    stageId !== undefined && boardStageIds.has(stageId) ? stageId : null;
  return taskIds.map((taskId) => {
    const taskEvents: HistoryEvent[] = allEvents.filter((event) => event.entityId === taskId);
    const row = rows.find((candidate) => candidate.id === taskId);
    return { taskId, changes: changesFromEvents(taskEvents, row, onBoard) };
  });
}

/** An event written straight to the history, as the importer or an autosave would write it. */
async function writeEvent(taskId: string, type: string, payload: object, minutesFromNow: number) {
  await db.insert(events).values({
    id: newId(),
    companyId: world.admin.companyId,
    type,
    entityType: 'task',
    entityId: taskId,
    actorType: 'user',
    actorId: world.admin.id,
    payload,
    occurredAt: new Date(Date.now() + minutesFromNow * 60_000),
  });
}

/** A description saved: the whole text before and after, as autosave writes it. */
const descriptionSave = (taskId: string, version: number, minutesFromNow: number) =>
  writeEvent(
    taskId,
    'task.updated',
    {
      before: { description: `<p>${'texto '.repeat(300)}${version - 1}</p>` },
      after: { description: `<p>${'texto '.repeat(300)}${version}</p>` },
    },
    minutesFromNow,
  );

/** A task the Runrun.it import wrote on the board, with Runrun.it's dates on its row. */
async function importedTask(number: number, stageId: string) {
  const taskId = newId();
  const createdAt = new Date(Date.now() - 10 * 86_400_000);
  await db.insert(tasks).values({
    id: taskId,
    companyId: world.admin.companyId,
    number,
    title: `Do Runrun.it ${number}`,
    boardId: world.boardId,
    stageId,
    projectId: world.projectId,
    position: `z${number}`,
    estimateMinutes: 120,
    enteredStageAt: createdAt,
    runrunitStartedAt: new Date(createdAt.getTime() + 86_400_000),
    runrunitClosedAt:
      stageId === world.doneId ? new Date(createdAt.getTime() + 3 * 86_400_000) : null,
    createdAt,
    updatedAt: createdAt,
  });
  await writeEvent(
    taskId,
    'task.imported',
    {
      source: 'runrunit',
      externalId: String(number),
      before: null,
      after: {
        number,
        boardId: world.boardId,
        stageId,
        title: `Do Runrun.it ${number}`,
        description: `<p>${'importado '.repeat(200)}</p>`,
        estimateMinutes: 120,
        createdAt: createdAt.toISOString(),
      },
    },
    -60,
  );
  return taskId;
}

/** A later run of the import that moved the task and changed its estimate. */
const reImport = (taskId: string, stageId: string, minutesFromNow: number) =>
  writeEvent(
    taskId,
    'task.imported',
    {
      source: 'runrunit',
      externalId: 'x',
      before: { stageId: world.backlogId, estimateMinutes: 120 },
      after: { stageId, estimateMinutes: 90 },
    },
    minutesFromNow,
  );

describe('the sprint charts read of a board’s task histories', () => {
  it('builds the same histories as reading every event of the tasks whole', async () => {
    const { run, newTask, boardId, doneId, backlogId } = world;
    const stageIds = new Set([backlogId, doneId]);

    // Made here: estimated, its description saved again and again, re-estimated, delivered.
    const worked = await newTask({ title: 'Trabalhada', estimateMinutes: 60 });
    for (const version of [1, 2, 3]) await descriptionSave(worked.id, version, version);
    await run(updateTask, { number: worked.number, changes: { estimateMinutes: 180 } });
    await descriptionSave(worked.id, 4, 5);
    await run(moveTask, { number: worked.number, stageId: doneId });

    // Renamed, then deleted: its name now comes from the events alone.
    const renamed = await newTask({ title: 'Nome antigo' });
    await run(updateTask, { number: renamed.number, changes: { title: 'Nome novo' } });
    await descriptionSave(renamed.id, 1, 6);
    await run(deleteTask, { number: renamed.number });

    // Moved to another board after a description save.
    const other = await run(createBoard, { name: 'Outro quadro' });
    const leaving = await newTask({ title: 'Vai embora', estimateMinutes: 30 });
    await descriptionSave(leaving.id, 1, 7);
    await run(moveTask, {
      number: leaving.number,
      boardId: other.board.id,
      stageId: other.stages[0]!.id,
    });

    // Imported; its first change here was only a description save, then the import ran again:
    // that later run is read by its date, like any change made here.
    const savedThenReImported = await importedTask(80_001, backlogId);
    await descriptionSave(savedThenReImported, 1, 8);
    await reImport(savedThenReImported, doneId, 9);

    // Imported, re-imported before anything was done here, then saved and delivered here.
    const reImportedFirst = await importedTask(80_002, backlogId);
    await reImport(reImportedFirst, backlogId, -30);
    await descriptionSave(reImportedFirst, 1, 10);
    await descriptionSave(reImportedFirst, 2, 11);
    await writeEvent(
      reImportedFirst,
      'task.moved',
      { fromStageId: backlogId, toStageId: doneId, fromPosition: 'a', toPosition: 'b' },
      12,
    );

    // Imported delivered, and only its description saved since.
    const onlySaved = await importedTask(80_003, doneId);
    await descriptionSave(onlySaved, 1, 13);

    // Imported and never touched.
    await importedTask(80_004, doneId);

    const expected = await plainHistories(boardId, stageIds);
    const read = await boardTaskHistories(db, world.admin.companyId, boardId, stageIds);

    // Task by task: neither read asks for an order of tasks, so it follows the plan PostgreSQL
    // picks, and the charts only add histories up.
    expect(byTask(read.histories.map(({ taskId, changes }) => ({ taskId, changes })))).toEqual(
      byTask(expected),
    );
    // The deleted task is named by its last title, the one its events gave it.
    expect(read.histories.find((task) => task.taskId === renamed.id)?.title).toBe('Nome novo');
    // The re-import after the description save counts by its own date (delivered at minute 9).
    const reImported = read.histories.find((task) => task.taskId === savedThenReImported)!;
    expect(reImported.changes.at(-2)).toMatchObject({ kind: 'placed', stageId: doneId });
  });
});
