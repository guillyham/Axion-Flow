// What each personal-automation action does (Então), through the app's own commands so that every
// permission, visibility rule and column rule applies exactly as when the owner clicks
// (plan 2026-12-03, batch 1). Each action reports whether it changed something; an action that
// cannot act throws, and the caller records why.
import {
  boardStages,
  companies,
  notifications,
  taskAssignees,
  taskFollowers,
  tags,
  taskTags,
  timeEntries,
  type Tx,
} from '@rr/db';
import { localNoonAfterDays, newId, type PersonalAutomationAction } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { CommandContext, Emit } from './bus.js';
import { createComment } from './comments.js';
import { runNestedCommand } from './nested-command.js';
import { setTaskTags } from './tags.js';
import { addTaskFollower } from './task-followers.js';
import { assertCanWriteTask } from './task-write-access.js';
import { moveTask, updateTask } from './tasks.js';
import { pauseTimer, startTimer } from './time.js';

type PendingEvent = Parameters<Emit>[0];

/** The task an action works on, as the run read it. */
export type ActionTask = {
  id: string;
  number: number;
  boardId: string;
  stageId: string;
  isUrgent: boolean;
  createdBy: string | null;
};

export type ActionContext = {
  tx: Tx;
  ctx: CommandContext;
  /** The rule's owner, whose action this is. */
  ownerId: string;
  automationId: string;
  triggerEventId: string;
  task: ActionTask;
};

/** The events an action wrote; none means there was nothing to change. */
export type ActionEffect = PendingEvent[];

/** Thrown when an action has nothing it could do on this task (a column of another board…). */
export class ActionNotApplicable extends Error {}

export async function runAction(
  action: PersonalAutomationAction,
  run: ActionContext,
): Promise<ActionEffect> {
  switch (action.kind) {
    case 'add_tags':
    case 'remove_tags':
      return changeTags(run, action.kind, action.tagIds);
    case 'move_to_stage':
      return moveToStage(run, action.stageId);
    case 'assign':
      return changeAssignees(run, action.userId, true);
    case 'unassign':
      return changeAssignees(run, action.userId, false);
    case 'follow':
      return follow(run);
    case 'set_urgent':
      return setUrgency(run, true);
    case 'clear_urgent':
      return setUrgency(run, false);
    case 'set_due_date':
      return setDueDate(run, action.dayCount);
    case 'add_comment':
      return runNestedCommand(run.tx, run.ctx, createComment, {
        number: run.task.number,
        body: action.body,
      });
    case 'notify_me':
      return notifyOwner(run);
    case 'start_timer':
      return startOwnTimer(run);
    case 'pause_timer':
      return pauseOwnTimer(run);
  }
}

/**
 * Tag actions keep the rule as it worked before batch 1: the owner must be able to write the task
 * (not only follow it), unrelated tags stay, and an archived tag is never added.
 */
async function changeTags(
  run: ActionContext,
  kind: 'add_tags' | 'remove_tags',
  tagIds: string[],
): Promise<ActionEffect> {
  await assertCanWriteTask(run.tx, run.ctx.actor, run.task);
  const current = await run.tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, run.task.id));
  const next = new Set(current.map((link) => link.tagId));
  if (kind === 'remove_tags') {
    for (const tagId of tagIds) next.delete(tagId);
  } else {
    const usable = await run.tx
      .select({ id: tags.id })
      .from(tags)
      .where(
        and(
          eq(tags.companyId, run.ctx.actor.companyId),
          inArray(tags.id, tagIds),
          eq(tags.isArchived, false),
        ),
      );
    for (const tag of usable) next.add(tag.id);
  }
  if (next.size === current.length && current.every((link) => next.has(link.tagId))) return [];
  return runNestedCommand(run.tx, run.ctx, setTaskTags, {
    number: run.task.number,
    tagIds: [...next],
  });
}

/** Moves within the task's own board only; a column of another board does not apply. */
async function moveToStage(run: ActionContext, stageId: string): Promise<ActionEffect> {
  const [stage] = await run.tx
    .select({ id: boardStages.id, boardId: boardStages.boardId })
    .from(boardStages)
    .where(eq(boardStages.id, stageId));
  if (!stage || stage.boardId !== run.task.boardId) throw new ActionNotApplicable();
  if (stage.id === run.task.stageId) return [];
  return runNestedCommand(run.tx, run.ctx, moveTask, {
    number: run.task.number,
    stageId: stage.id,
  });
}

async function changeAssignees(
  run: ActionContext,
  userId: string,
  shouldBeAssigned: boolean,
): Promise<ActionEffect> {
  const rows = await run.tx
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, run.task.id));
  const current = rows.map((row) => row.userId);
  const isAssigned = current.some((id) => id.toUpperCase() === userId.toUpperCase());
  if (isAssigned === shouldBeAssigned) return [];
  const assigneeIds = shouldBeAssigned
    ? [...current, userId]
    : current.filter((id) => id.toUpperCase() !== userId.toUpperCase());
  return runNestedCommand(run.tx, run.ctx, updateTask, {
    number: run.task.number,
    changes: { assigneeIds },
  });
}

async function follow(run: ActionContext): Promise<ActionEffect> {
  const [following] = await run.tx
    .select({ userId: taskFollowers.userId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, run.task.id), eq(taskFollowers.userId, run.ownerId)));
  if (following) return [];
  return runNestedCommand(run.tx, run.ctx, addTaskFollower, {
    number: run.task.number,
    userId: run.ownerId,
  });
}

async function setUrgency(run: ActionContext, isUrgent: boolean): Promise<ActionEffect> {
  if (run.task.isUrgent === isUrgent) return [];
  return runNestedCommand(run.tx, run.ctx, updateTask, {
    number: run.task.number,
    changes: { isUrgent },
  });
}

/** `dayCount` days after the rule runs, at local noon in the company's zone, like the pickers. */
async function setDueDate(run: ActionContext, dayCount: number): Promise<ActionEffect> {
  const [company] = await run.tx
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, run.ctx.actor.companyId));
  const timeZone = company?.timezone || 'America/Sao_Paulo';
  const desiredDueAt = localNoonAfterDays(run.ctx.now, dayCount, timeZone).toISOString();
  return runNestedCommand(run.tx, run.ctx, updateTask, {
    number: run.task.number,
    changes: { desiredDueAt },
  });
}

/**
 * An in-app notification to the owner. One per trigger event and person, even when several of
 * their rules ask for it (the table's unique key); it lists only while they see the task.
 */
async function notifyOwner(run: ActionContext): Promise<ActionEffect> {
  const id = newId();
  const written = await run.tx
    .insert(notifications)
    .values({
      id,
      companyId: run.ctx.actor.companyId,
      userId: run.ownerId,
      kind: 'automation',
      taskId: run.task.id,
      actorId: null,
      eventId: run.triggerEventId,
      data: { automationId: run.automationId },
      createdAt: run.ctx.now,
      readAt: null,
    })
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  if (written.length === 0) return [];
  return [
    {
      type: 'notification.created',
      entityType: 'notification',
      entityId: id,
      payload: {
        after: {
          userId: run.ownerId,
          kind: 'automation',
          taskId: run.task.id,
          actorId: null,
          sourceEventId: run.triggerEventId,
          data: { automationId: run.automationId },
        },
      },
    },
  ];
}

/**
 * The owner's running timer, by `running_user_id` as the timer commands find it: hours typed by
 * hand have no end either, so "no end" alone took them for the timer (2026-12-04).
 */
async function runningEntryOfOwner(run: ActionContext) {
  const [entry] = await run.tx
    .select({ taskId: timeEntries.taskId })
    .from(timeEntries)
    .where(eq(timeEntries.runningUserId, run.ownerId));
  return entry ?? null;
}

/** Play for the owner only: starting it pauses whatever else they were counting (spec §15). */
async function startOwnTimer(run: ActionContext): Promise<ActionEffect> {
  const running = await runningEntryOfOwner(run);
  if (running?.taskId === run.task.id) return [];
  return runNestedCommand(run.tx, run.ctx, startTimer, { number: run.task.number });
}

async function pauseOwnTimer(run: ActionContext): Promise<ActionEffect> {
  const running = await runningEntryOfOwner(run);
  if (running?.taskId !== run.task.id) return [];
  return runNestedCommand(run.tx, run.ctx, pauseTimer, { number: run.task.number });
}
