// Personal automations, after commit (plan 2026-12-03 batch 1; spec §7 reactive rules): the worker
// reads each event, finds the enabled rules it starts, and runs each one for its task as the rule's
// owner (`personalAutomations.apply`), caused by that event.
//
// Who a rule reacts to (`actorScope`):
// - `me`: the owner's own action, on that task;
// - `others` / `anyone`: someone else's action, only on a task in the owner's orbit (they are an
//   assignee, its creator or a follower, the three lists of Eu), or one that is about them
//   (assigned to them, a mention of them).
// Only people's actions start rules: the system (schedule pauses), tokens and the importer never
// do. Events a rule wrote (`automation_id` set) never start rules, so rules cannot loop.
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { applyPersonalAutomation } from '@rr/api/src/commands/personal-automation-apply.js';
import {
  readEnabledAutomationsFor,
  type StoredPersonalAutomation,
} from '@rr/api/src/commands/personal-automation-records.js';
import { userActor } from '@rr/api/src/commands/users.js';
import { boardStages, taskAssignees, taskFollowers, tasks, users, type Db } from '@rr/db';
import type { EventPayload, PersonalAutomationTrigger, StoredEvent } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { EventHandler } from './outbox.js';

/** One thing that happened that rules may react to. */
type Occurrence = {
  trigger: PersonalAutomationTrigger;
  taskId: string;
  /** For `task_moved_to_stage`: the column the task went into. */
  stageId?: string;
  /** Whom it is about: the timer's person, the person assigned, the people mentioned. */
  aboutUserIds?: string[];
};

/** What the event means for rules; empty for events no rule reacts to. */
async function occurrencesOf(db: Db, event: StoredEvent): Promise<Occurrence[]> {
  switch (event.type) {
    case 'time_entry.started': {
      const { after } = event.payload as EventPayload<'time_entry.started'>;
      return [{ trigger: 'timer_started', taskId: after.taskId, aboutUserIds: [after.userId] }];
    }
    case 'time_entry.stopped': {
      const stopped = event.payload as EventPayload<'time_entry.stopped'>;
      // A pause or a switch to another task; a delivery or someone else ending it is not a pause.
      if (stopped.reason !== 'paused' && stopped.reason !== 'switched') return [];
      return [{ trigger: 'timer_paused', taskId: stopped.taskId, aboutUserIds: [stopped.userId] }];
    }
    case 'task.created':
      return [{ trigger: 'task_created', taskId: event.entityId }];
    case 'task.assigned': {
      const { userId } = event.payload as EventPayload<'task.assigned'>;
      return [{ trigger: 'task_assigned_to_me', taskId: event.entityId, aboutUserIds: [userId] }];
    }
    case 'task.reopened':
      return [{ trigger: 'task_reopened', taskId: event.entityId }];
    case 'task.moved':
      return movedOccurrences(db, event);
    case 'comment.created': {
      const { after, copyOf } = event.payload as EventPayload<'comment.created'>;
      const commented: Occurrence = { trigger: 'comment_added', taskId: after.taskId };
      // A copy on the main task repeats the original's mentions, already told once.
      if (copyOf !== undefined || after.mentions.length === 0) return [commented];
      return [
        commented,
        { trigger: 'mentioned', taskId: after.taskId, aboutUserIds: after.mentions },
      ];
    }
    default:
      return [];
  }
}

/** Into a column: that column's rules, plus delivered or aborted when it finishes the task. */
async function movedOccurrences(db: Db, event: StoredEvent): Promise<Occurrence[]> {
  const { fromStageId, toStageId } = event.payload as EventPayload<'task.moved'>;
  if (fromStageId === toStageId) return [];
  const stages = await db
    .select({
      id: boardStages.id,
      timeBehaviour: boardStages.timeBehaviour,
      isAborted: boardStages.isAborted,
    })
    .from(boardStages)
    .where(inArray(boardStages.id, [fromStageId, toStageId]));
  const from = stages.find((stage) => stage.id === fromStageId);
  const to = stages.find((stage) => stage.id === toStageId);
  const occurrences: Occurrence[] = [
    { trigger: 'task_moved_to_stage', taskId: event.entityId, stageId: toStageId },
  ];
  if (to?.timeBehaviour === 'done' && from?.timeBehaviour !== 'done')
    occurrences.push({
      trigger: to.isAborted ? 'task_aborted' : 'task_delivered',
      taskId: event.entityId,
    });
  return occurrences;
}

function sameId(left: string, right: string): boolean {
  return left.toUpperCase() === right.toUpperCase();
}

/** Whether the owner is an assignee, the creator or a follower of the task. */
async function isInOrbit(db: Db, ownerId: string, taskId: string): Promise<boolean> {
  const [task] = await db
    .select({ createdBy: tasks.createdBy })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) return false;
  if (task.createdBy !== null && sameId(task.createdBy, ownerId)) return true;
  const [assigned] = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, taskId), eq(taskAssignees.userId, ownerId)));
  if (assigned) return true;
  const [following] = await db
    .select({ userId: taskFollowers.userId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, ownerId)));
  return following !== undefined;
}

/** Whether this occurrence, done by `actorId`, starts this rule (see the top of the file). */
async function startsRule(
  db: Db,
  rule: StoredPersonalAutomation,
  occurrence: Occurrence,
  actorId: string,
): Promise<boolean> {
  if (rule.trigger !== occurrence.trigger) return false;
  if (rule.trigger === 'task_moved_to_stage') {
    if (rule.triggerStageId === null || occurrence.stageId === undefined) return false;
    if (!sameId(rule.triggerStageId, occurrence.stageId)) return false;
  }
  const ownerActed = sameId(actorId, rule.userId);
  if (rule.actorScope === 'me' && !ownerActed) return false;
  if (rule.actorScope === 'others' && ownerActed) return false;
  if (occurrence.aboutUserIds !== undefined)
    return occurrence.aboutUserIds.some((userId) => sameId(userId, rule.userId));
  return ownerActed || isInOrbit(db, rule.userId, occurrence.taskId);
}

/** Active people, with what `userActor` needs; bots never own rules that run. */
async function activeOwners(db: Db, companyId: string, userIds: string[]) {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
        inArray(users.id, userIds),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

export function createPersonalAutomationHandler(deps: { db: Db; now?: () => Date }): EventHandler {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  return {
    name: 'personal-automations',
    async handle(event) {
      if (event.automationId) return;
      if (event.actorType !== 'user') return;
      const occurrences = await occurrencesOf(db, event);
      if (occurrences.length === 0) return;
      const rules = await readEnabledAutomationsFor(db, event.companyId, [
        ...new Set(occurrences.map((occurrence) => occurrence.trigger)),
      ]);
      if (rules.length === 0) return;
      const owners = await activeOwners(db, event.companyId, [
        ...new Set(rules.map((rule) => rule.userId)),
      ]);
      // Oldest rules first, as the list shows them; each run is its own transaction.
      for (const rule of rules) {
        const owner = owners.get(rule.userId);
        if (!owner) continue;
        for (const occurrence of occurrences) {
          if (!(await startsRule(db, rule, occurrence, event.actorId))) continue;
          await executeCommand(
            db,
            { actor: userActor(owner), now: now(), causationId: event.id, automationId: rule.id },
            applyPersonalAutomation,
            { automationId: rule.id, taskId: occurrence.taskId, triggerEventId: event.id },
          );
        }
      }
    },
  };
}
