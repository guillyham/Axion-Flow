// The `company` topic: every change in the company that the subscriber may see, so every open
// screen (Eu, Quadros, Equipes, the task tabs, the settings modals, …) can reload what it shows,
// whoever made the change. The web app holds one socket on this topic for as long as someone is
// signed in, and maps each event to the queries it makes stale (apps/web/src/live/eventKeys.ts;
// the audit is docs/live-updates.md).
//
// What travels is only what says which screens to reload: the event's type, its entity, and its
// `subject` (the task's number and board ids). The payload is always `{}`: the reload reads the
// data again through the REST API, where visibility.ts decides what the person sees.
//
// Who hears an event:
// - about a task (its own events, its time, comments and files, a board rule's run from it): who
//   sees the task now;
// - a task deleted: who sees its board (the task itself is gone);
// - about a board: who sees the board; a deleted board, everyone in the company (no one can be
//   asked any more; the id alone tells nothing);
// - the company's catalogue (people, teams, clients, projects, types, tags, justification reasons,
//   permission profiles): everyone in the company, since only the id travels and the reload
//   decides what each person sees;
// - a person's own things (favourite boards, a notification read): that person;
// - the error registry: who may open it;
// - a custom report saved, renamed or deleted: who may open custom reports (its runs go to no one:
//   no screen counts them).
// Imports (`*.imported`, thousands at a time), sessions, tokens, passwords and preferences are
// never sent: no screen shows them, or (preferences) the screen keeps them itself.
import {
  actorsWhoSeeBoard,
  actorsWhoSeeTask,
  canSee,
  canSeeCustomReports,
  canSeeErrorRegistry,
  canSeeIntegrationSettings,
  tasks,
  type Db,
} from '@rr/db';
import type { Actor, EventPayload, StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { EVERYONE_LISTENING, oneAtATime, type Audience } from './audience.js';
import { taskOfCommentOrFile, taskOfTimeEntry } from './task-of-event.js';

export const COMPANY_TOPIC = 'company';

/** What a `company` event is about, beyond its entity: enough to know which screens reload. */
export type LiveEventSubject = {
  taskNumber?: number;
  /** The task's board, and for a move to another board the board it left too. */
  boardIds?: string[];
};

/** How a `company` event goes out: what it says it is about, and who may hear it. */
export type CompanyDelivery = {
  subject: LiveEventSubject;
  whoMayHear: Audience;
};

/** The company's catalogue: every screen with a picker or a name may show it. */
const CATALOGUE_EVENTS = new Set([
  'company.updated',
  'user.created',
  'user.updated',
  'user.deleted',
  'user.photo_changed',
  'user.profile_assigned',
  'user.work_schedule_set',
  'user.time_off_added',
  'user.time_off_updated',
  'user.time_off_removed',
  'permission_profile.created',
  'permission_profile.updated',
  'permission_profile.deleted',
  'team.created',
  'team.updated',
  'team.task_types_set',
  'company.holiday_added',
  'company.holiday_updated',
  'company.holiday_removed',
  'user.holiday_added',
  'user.holiday_updated',
  'user.holiday_removed',
  'team.deleted',
  'team.member_added',
  'team.member_removed',
  'client.created',
  'client.updated',
  'project.created',
  'project.updated',
  'task_type.created',
  'task_type.updated',
  'tag.created',
  'tag.updated',
  'justification_reason.created',
  'justification_reason.updated',
]);

/** A person's own lists: the user the event's entity is. */
const OWN_EVENTS = new Set([
  'user.board_favourited',
  'user.board_unfavourited',
  'user.task_priorities_set',
  'user.automation_set',
  'user.api_credentials_regenerated',
]);

/** How the `company` topic delivers `event`, or null when it is not sent on it. */
export async function companyDelivery(db: Db, event: StoredEvent): Promise<CompanyDelivery | null> {
  if (event.type.endsWith('.imported')) return null;
  if (CATALOGUE_EVENTS.has(event.type)) return { subject: {}, whoMayHear: EVERYONE_LISTENING };
  if (OWN_EVENTS.has(event.type)) {
    const isTheirs = async (actor: Actor) => actor.userId === event.entityId;
    return { subject: {}, whoMayHear: oneAtATime(isTheirs) };
  }
  if (event.type === 'notification.read') {
    const seesIt = (actor: Actor) => canSee('notification', db, actor, event.entityId);
    return { subject: {}, whoMayHear: oneAtATime(seesIt) };
  }
  if (event.type.startsWith('webhook.')) {
    const seesWebhooks = (actor: Actor) =>
      canSeeIntegrationSettings(db, actor, 'integrations.webhooks');
    return { subject: {}, whoMayHear: oneAtATime(seesWebhooks) };
  }
  if (event.type === 'error_group.updated') {
    const seesRegistry = (actor: Actor) => canSeeErrorRegistry(db, actor);
    return { subject: {}, whoMayHear: oneAtATime(seesRegistry) };
  }
  if (event.entityType === 'custom_report') {
    const seesCustomReports = (actor: Actor) => canSeeCustomReports(db, actor);
    return { subject: {}, whoMayHear: oneAtATime(seesCustomReports) };
  }
  if (event.type.startsWith('board.') && event.entityType === 'board') {
    return boardDelivery(db, event);
  }
  if (event.type === 'task.deleted') return deletedTaskDelivery(db, event);
  const taskId = taskOf(event);
  if (taskId !== null) return taskDelivery(db, event, taskId);
  return null;
}

function boardDelivery(db: Db, event: StoredEvent): CompanyDelivery {
  const boardId = event.entityId;
  const subject = { boardIds: [boardId] };
  if (event.type === 'board.deleted') return { subject, whoMayHear: EVERYONE_LISTENING };
  return { subject, whoMayHear: (actors) => actorsWhoSeeBoard(db, actors, boardId) };
}

/** The task row is gone; the event names its number and (since this topic came) its board. */
function deletedTaskDelivery(db: Db, event: StoredEvent): CompanyDelivery | null {
  const { number, boardId } = event.payload as EventPayload<'task.deleted'>;
  if (boardId === undefined) return null;
  return {
    subject: { taskNumber: number, boardIds: [boardId] },
    whoMayHear: (actors) => actorsWhoSeeBoard(db, actors, boardId),
  };
}

/**
 * The task an event is about: a task's own events, and those of its time, comments and files. A
 * board rule's run is about the task that started it (its Registro and its board's rule cards).
 */
function taskOf(event: StoredEvent): string | null {
  if (event.entityType === 'task') return event.entityId;
  if (event.type === 'board_automation.ran') {
    return (event.payload as EventPayload<'board_automation.ran'>).taskId;
  }
  return taskOfTimeEntry(event) ?? taskOfCommentOrFile(event);
}

async function taskDelivery(
  db: Db,
  event: StoredEvent,
  taskId: string,
): Promise<CompanyDelivery | null> {
  const [task] = await db
    .select({ number: tasks.number, boardId: tasks.boardId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, event.companyId)));
  if (!task) return null;
  return {
    subject: { taskNumber: task.number, boardIds: boardsOfTaskEvent(event, task.boardId) },
    whoMayHear: (actors) => actorsWhoSeeTask(db, actors, taskId),
  };
}

/** The task's board now, and for a move to another board the other board named too. */
function boardsOfTaskEvent(event: StoredEvent, currentBoardId: string): string[] {
  if (event.type !== 'task.moved') return [currentBoardId];
  const { fromBoardId, toBoardId } = event.payload as EventPayload<'task.moved'>;
  const named = [currentBoardId, fromBoardId, toBoardId].filter((id) => id !== undefined);
  return [...new Set(named)];
}
