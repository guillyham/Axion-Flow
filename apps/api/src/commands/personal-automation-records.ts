// Reading and writing personal automations as rows: the owner's own list (Eu › Automações) and,
// for the worker, every enabled rule of a company with given triggers. Shared by the CRUD commands
// and rule execution without importing command definitions.
import {
  personalAutomations,
  personalAutomationActions,
  personalAutomationActionTags,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  newId,
  type Actor,
  type PersonalAutomationAction,
  type PersonalAutomationBody,
  type PersonalAutomationResponse,
  type PersonalAutomationTrigger,
} from '@rr/shared';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';

/** A stored rule as the API shows it, without its run statistics, plus its owner. */
export type StoredPersonalAutomation = Omit<PersonalAutomationResponse, 'stats'> & {
  userId: string;
};

type AutomationRow = typeof personalAutomations.$inferSelect;
type ActionRow = typeof personalAutomationActions.$inferSelect;

export function personalAutomationOwner(actor: Actor): string {
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  return actor.userId;
}

/** The actor's own rules, oldest first; with `triggers`, only the enabled ones for those. */
export async function readPersonalAutomations(
  db: Db | Tx,
  actor: Actor,
  triggers?: PersonalAutomationTrigger[],
  lock = false,
): Promise<StoredPersonalAutomation[]> {
  const where = [
    eq(personalAutomations.companyId, actor.companyId),
    eq(personalAutomations.userId, personalAutomationOwner(actor)),
  ];
  if (triggers)
    where.push(
      eq(personalAutomations.isEnabled, true),
      inArray(personalAutomations.trigger, triggers),
    );
  return readRules(db, and(...where)!, lock);
}

/** Every enabled rule of the company with one of `triggers`, whoever owns it, oldest first. */
export async function readEnabledAutomationsFor(
  db: Db | Tx,
  companyId: string,
  triggers: PersonalAutomationTrigger[],
): Promise<StoredPersonalAutomation[]> {
  if (triggers.length === 0) return [];
  return readRules(
    db,
    and(
      eq(personalAutomations.companyId, companyId),
      eq(personalAutomations.isEnabled, true),
      inArray(personalAutomations.trigger, triggers),
    )!,
  );
}

/** One rule by id, in the company, whoever owns it; null when it is gone. */
export async function readAutomationById(
  db: Db | Tx,
  companyId: string,
  automationId: string,
): Promise<StoredPersonalAutomation | null> {
  const [rule] = await readRules(
    db,
    and(
      eq(personalAutomations.companyId, companyId),
      eq(personalAutomations.id, automationId.toUpperCase()),
    )!,
  );
  return rule ?? null;
}

async function readRules(
  db: Db | Tx,
  where: SQL,
  lock = false,
): Promise<StoredPersonalAutomation[]> {
  const query = db
    .select()
    .from(personalAutomations)
    .where(where)
    .orderBy(asc(personalAutomations.createdAt), asc(personalAutomations.id));
  const rows = await (lock ? query.for('share') : query);
  if (rows.length === 0) return [];
  const actionsByRule = await readActions(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => toRule(row, actionsByRule.get(row.id) ?? []));
}

async function readActions(
  db: Db | Tx,
  automationIds: string[],
): Promise<Map<string, PersonalAutomationAction[]>> {
  const actions = await db
    .select()
    .from(personalAutomationActions)
    .where(inArray(personalAutomationActions.automationId, automationIds))
    .orderBy(asc(personalAutomationActions.position));
  const links =
    actions.length === 0
      ? []
      : await db
          .select()
          .from(personalAutomationActionTags)
          .where(
            inArray(
              personalAutomationActionTags.actionId,
              actions.map((action) => action.id),
            ),
          );
  const tagsByAction = new Map<string, string[]>();
  for (const link of links) {
    const ids = tagsByAction.get(link.actionId) ?? [];
    ids.push(link.tagId);
    tagsByAction.set(link.actionId, ids);
  }
  const actionsByRule = new Map<string, PersonalAutomationAction[]>();
  for (const action of actions) {
    const list = actionsByRule.get(action.automationId) ?? [];
    list.push(toAction(action, (tagsByAction.get(action.id) ?? []).sort()));
    actionsByRule.set(action.automationId, list);
  }
  return actionsByRule;
}

function toRule(row: AutomationRow, actions: PersonalAutomationAction[]): StoredPersonalAutomation {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    description: row.description,
    isEnabled: row.isEnabled,
    trigger: row.trigger,
    actorScope: row.actorScope,
    triggerStageId: row.triggerStageId,
    conditions: {
      boardId: row.boardId,
      projectId: row.projectId,
      taskTypeId: row.taskTypeId,
      stageId: row.stageId,
      tag: row.tagId === null ? null : { tagId: row.tagId, presence: row.tagPresence ?? 'has' },
      urgency: row.urgencyCondition,
      assignee: row.assigneeCondition,
      delivery: row.deliveryCondition,
    },
    actions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * A stored action row as the API shape. A `move_to_stage` whose column was removed has no
 * `stageId` left; it keeps an empty one, which matches no column, so the run skips it.
 */
function toAction(row: ActionRow, tagIds: string[]): PersonalAutomationAction {
  switch (row.kind) {
    case 'add_tags':
    case 'remove_tags':
      return { kind: row.kind, tagIds };
    case 'move_to_stage':
      return { kind: row.kind, stageId: row.stageId ?? '' };
    case 'assign':
    case 'unassign':
      return { kind: row.kind, userId: row.userId ?? '' };
    case 'set_due_date':
      return { kind: row.kind, dayCount: row.dayCount ?? 0 };
    case 'add_comment':
      return { kind: row.kind, body: row.commentBody ?? '' };
    default:
      return { kind: row.kind };
  }
}

/** The rule's columns, as written by create and update. */
export function automationColumns(body: PersonalAutomationBody) {
  const { conditions } = body;
  return {
    name: body.name,
    description: body.description,
    isEnabled: body.isEnabled,
    trigger: body.trigger,
    actorScope: body.actorScope,
    triggerStageId: body.triggerStageId,
    boardId: conditions.boardId,
    projectId: conditions.projectId,
    taskTypeId: conditions.taskTypeId,
    stageId: conditions.stageId,
    tagId: conditions.tag?.tagId ?? null,
    tagPresence: conditions.tag?.presence ?? null,
    urgencyCondition: conditions.urgency,
    assigneeCondition: conditions.assignee,
    deliveryCondition: conditions.delivery,
  };
}

/** Replaces the rule's actions with `actions`, in order. */
export async function storeActions(
  tx: Tx,
  automationId: string,
  actions: PersonalAutomationAction[],
): Promise<void> {
  await tx
    .delete(personalAutomationActions)
    .where(eq(personalAutomationActions.automationId, automationId));
  for (const [position, action] of actions.entries()) {
    const id = newId();
    await tx.insert(personalAutomationActions).values({
      id,
      automationId,
      position,
      kind: action.kind,
      stageId: action.kind === 'move_to_stage' ? action.stageId : null,
      userId: action.kind === 'assign' || action.kind === 'unassign' ? action.userId : null,
      dayCount: action.kind === 'set_due_date' ? action.dayCount : null,
      commentBody: action.kind === 'add_comment' ? action.body : null,
    });
    if (action.kind === 'add_tags' || action.kind === 'remove_tags')
      await tx
        .insert(personalAutomationActionTags)
        .values(action.tagIds.map((tagId) => ({ actionId: id, tagId })));
  }
}
