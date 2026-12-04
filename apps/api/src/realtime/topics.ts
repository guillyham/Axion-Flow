// The `board:` and `task:` topics (relay.ts): who may subscribe to one, and which of them an event
// belongs to, each with the visibility question that decides who may get it.
import {
  actorsWhoSeeBoard,
  actorsWhoSeeTask,
  canSeeBoard,
  tasks,
  visibleTasks,
  type Db,
} from '@rr/db';
import { TASK_NUMBER_MAX, type Actor, type EventPayload, type StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { Audience } from './audience.js';
import { COMPANY_TOPIC } from './company-topic.js';
import { taskOfCommentOrFile, taskOfTimeEntry } from './task-of-event.js';

/** A topic an event goes to, and who of those listening may hear it there. */
export type EventTopic = { topic: string; whoMayHear: Audience };

const BOARD_TOPIC = /^board:([0-9A-HJKMNP-TV-Z]{26})$/;
const TASK_TOPIC = /^task:([1-9]\d{0,15})$/;

/** Whether the actor may hear about this topic; the same single query whatever the answer. */
export async function canSubscribe(db: Db, actor: Actor, topic: string): Promise<boolean> {
  // Everyone hears their own company; what each event may say is checked when it is sent.
  if (topic === COMPANY_TOPIC) return true;
  const boardId = BOARD_TOPIC.exec(topic)?.[1];
  if (boardId !== undefined) return canSeeBoard(db, actor, boardId);

  const digits = TASK_TOPIC.exec(topic)?.[1];
  if (digits === undefined || Number(digits) > TASK_NUMBER_MAX) return false;
  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        eq(tasks.number, Number(digits)),
        visibleTasks(db, actor),
      ),
    );
  return task !== undefined;
}

/** The topics an event belongs to; none for an event that is not about a board or a task. */
export async function topicsOf(db: Db, event: StoredEvent): Promise<EventTopic[]> {
  if (event.type.startsWith('board.') && event.entityType === 'board') {
    return [onBoardTopic(db, event.entityId)];
  }
  const ofTask = taskOfCommentOrFile(event);
  if (ofTask !== null) {
    const [task] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.id, ofTask), eq(tasks.companyId, event.companyId)));
    if (!task) return [];
    return [onTaskTopic(db, task.number, ofTask)];
  }
  const isTaskEvent = event.type.startsWith('task.') && event.entityType === 'task';
  const timeTaskId = taskOfTimeEntry(event);
  if (!isTaskEvent && timeTaskId === null) return [];

  const taskId = timeTaskId ?? event.entityId;
  const [task] = await db
    .select({ number: tasks.number, boardId: tasks.boardId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, event.companyId)));
  if (!task) return [];
  const boardIds = [task.boardId, ...otherBoardsMovedBetween(event, task.boardId)];
  return [
    ...boardIds.map((boardId) => onBoardTopic(db, boardId)),
    onTaskTopic(db, task.number, taskId),
  ];
}

/** A board's topic: who sees the board hears it. */
function onBoardTopic(db: Db, boardId: string): EventTopic {
  return {
    topic: `board:${boardId}`,
    whoMayHear: (actors) => actorsWhoSeeBoard(db, actors, boardId),
  };
}

/** A task's topic: who sees the task hears it. */
function onTaskTopic(db: Db, taskNumber: number, taskId: string): EventTopic {
  return {
    topic: `task:${taskNumber}`,
    whoMayHear: (actors) => actorsWhoSeeTask(db, actors, taskId),
  };
}

/**
 * The other boards a task event concerns besides the task's board now: a `task.moved` to another
 * board is also the old board's news (the card leaves it), and the new board's should the task
 * have moved on since.
 */
function otherBoardsMovedBetween(event: StoredEvent, currentBoardId: string): string[] {
  if (event.type !== 'task.moved') return [];
  const { fromBoardId, toBoardId } = event.payload as EventPayload<'task.moved'>;
  const named = [fromBoardId, toBoardId].filter((id) => id !== undefined);
  return [...new Set(named)].filter((id) => id !== currentBoardId);
}
