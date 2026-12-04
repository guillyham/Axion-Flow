// Own-rule CRUD (Eu › Automações); ownership comes from authentication, never the request body.
import {
  assertCanSee,
  boardStages,
  personalAutomations,
  tags,
  taskTypes,
  users,
  type Tx,
} from '@rr/db';
import {
  AppError,
  MAX_PERSONAL_AUTOMATIONS,
  idInput,
  newId,
  personalAutomationBody,
  type Actor,
  type PersonalAutomationAction,
  type PersonalAutomationBody,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type Emit } from './bus.js';
import {
  automationColumns,
  personalAutomationOwner,
  readPersonalAutomations,
  storeActions,
  type StoredPersonalAutomation,
} from './personal-automation-records.js';
export { readPersonalAutomations } from './personal-automation-records.js';

async function lockOwner(tx: Tx, actor: Actor) {
  const userId = personalAutomationOwner(actor);
  const [owner] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.companyId, actor.companyId), eq(users.id, userId)))
    .for('update');
  if (!owner) throw new AppError('not_found', 404);
  return owner.id;
}

/**
 * Everything the rule names must exist in the company and, for boards, projects and columns, be
 * visible to the owner (404 otherwise, never 403). What a previous version already named may stay
 * after access to it ended, so the owner can still switch the rule off or edit something else.
 */
async function validateReferences(
  tx: Tx,
  actor: Actor,
  body: PersonalAutomationBody,
  previous?: PersonalAutomationBody,
) {
  const { boardId, projectId, taskTypeId } = body.conditions;
  if (boardId && boardId !== previous?.conditions.boardId)
    await assertCanSee('board', tx, actor, boardId);
  if (projectId && projectId !== previous?.conditions.projectId)
    await assertCanSee('project', tx, actor, projectId);
  if (taskTypeId) {
    const [type] = await tx
      .select({ id: taskTypes.id })
      .from(taskTypes)
      .where(and(eq(taskTypes.id, taskTypeId), eq(taskTypes.companyId, actor.companyId)));
    if (!type) throw new AppError('not_found', 404);
  }
  await assertColumnsVisible(tx, actor, columnsOf(body), previous ? columnsOf(previous) : []);
  await assertPeopleExist(tx, actor, body);
  await assertTagsUsable(tx, actor, body, previous);
}

/** Every column the rule names: its trigger's, its condition's and its actions'. */
function columnsOf(body: PersonalAutomationBody): string[] {
  const ids = [body.triggerStageId, body.conditions.stageId];
  for (const action of body.actions) if (action.kind === 'move_to_stage') ids.push(action.stageId);
  return ids.filter((id): id is string => id !== null);
}

async function assertColumnsVisible(tx: Tx, actor: Actor, columns: string[], kept: string[]) {
  const added = [...new Set(columns)].filter((id) => !kept.includes(id));
  if (added.length === 0) return;
  const found = await tx
    .select({ id: boardStages.id, boardId: boardStages.boardId })
    .from(boardStages)
    .where(and(eq(boardStages.companyId, actor.companyId), inArray(boardStages.id, added)));
  if (found.length !== added.length) throw new AppError('not_found', 404);
  for (const boardId of new Set(found.map((stage) => stage.boardId)))
    await assertCanSee('board', tx, actor, boardId);
}

async function assertPeopleExist(tx: Tx, actor: Actor, body: PersonalAutomationBody) {
  const userIds = [
    ...new Set(
      body.actions.flatMap((action) =>
        action.kind === 'assign' || action.kind === 'unassign' ? [action.userId] : [],
      ),
    ),
  ];
  if (userIds.length === 0) return;
  const found = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.companyId, actor.companyId), inArray(users.id, userIds)));
  if (found.length !== userIds.length) throw new AppError('not_found', 404);
}

/** Tags must belong to the company; an archived tag cannot be newly added by a rule. */
async function assertTagsUsable(
  tx: Tx,
  actor: Actor,
  body: PersonalAutomationBody,
  previous?: PersonalAutomationBody,
) {
  const tagIds = [
    ...new Set([
      ...body.actions.flatMap(tagIdsOf),
      ...(body.conditions.tag ? [body.conditions.tag.tagId] : []),
    ]),
  ];
  if (tagIds.length === 0) return;
  const found = await tx
    .select()
    .from(tags)
    .where(and(eq(tags.companyId, actor.companyId), inArray(tags.id, tagIds)));
  if (found.length !== tagIds.length) throw new AppError('not_found', 404);
  const previouslyAdded = new Set(
    (previous?.actions ?? []).flatMap((old) => (old.kind === 'add_tags' ? old.tagIds : [])),
  );
  for (const action of body.actions) {
    if (action.kind !== 'add_tags') continue;
    const newlyArchived = found.some(
      (tag) => tag.isArchived && action.tagIds.includes(tag.id) && !previouslyAdded.has(tag.id),
    );
    if (newlyArchived) throw new AppError('invalid_tag', 422);
  }
}

function tagIdsOf(action: PersonalAutomationAction): string[] {
  return action.kind === 'add_tags' || action.kind === 'remove_tags' ? action.tagIds : [];
}

function snapshot(rule: StoredPersonalAutomation): PersonalAutomationBody {
  const { id: _, userId: __, createdAt: ___, updatedAt: ____, ...body } = rule;
  return body;
}

function emitChange(
  emit: Emit,
  ctx: CommandContext,
  automationId: string,
  before: PersonalAutomationBody | null,
  after: PersonalAutomationBody | null,
) {
  emit({
    type: 'user.automation_set',
    entityType: 'user',
    entityId: personalAutomationOwner(ctx.actor),
    payload: { automationId, before, after },
  });
}

async function ownRule(tx: Tx, actor: Actor, id: string) {
  const rules = await readPersonalAutomations(tx, actor, undefined, true);
  const rule = rules.find((rule) => rule.id.toUpperCase() === id.toUpperCase());
  if (!rule) throw new AppError('not_found', 404);
  return rule;
}

export const createPersonalAutomation = defineCommand({
  name: 'personalAutomations.create',
  input: personalAutomationBody,
  async run(tx, ctx, body, io): Promise<StoredPersonalAutomation> {
    const userId = await lockOwner(tx, ctx.actor);
    const existing = await readPersonalAutomations(tx, ctx.actor);
    if (existing.length >= MAX_PERSONAL_AUTOMATIONS)
      throw new AppError('validation', 400, {
        issues: [{ path: 'name', message: 'At most 50 personal automations' }],
      });
    await validateReferences(tx, ctx.actor, body);
    const id = newId();
    await tx.insert(personalAutomations).values({
      id,
      companyId: ctx.actor.companyId,
      userId,
      ...automationColumns(body),
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    await storeActions(tx, id, body.actions);
    emitChange(io.emit, ctx, id, null, body);
    return {
      id,
      userId,
      ...body,
      createdAt: ctx.now.toISOString(),
      updatedAt: ctx.now.toISOString(),
    };
  },
});

export const updatePersonalAutomation = defineCommand({
  name: 'personalAutomations.update',
  input: personalAutomationBody.safeExtend({ id: idInput.transform((id) => id.toUpperCase()) }),
  async run(tx, ctx, { id, ...body }, io): Promise<StoredPersonalAutomation> {
    await lockOwner(tx, ctx.actor);
    const existing = await ownRule(tx, ctx.actor, id);
    const before = snapshot(existing);
    await validateReferences(tx, ctx.actor, body, before);
    if (JSON.stringify(before) === JSON.stringify(body)) return existing;
    await tx
      .update(personalAutomations)
      .set({ ...automationColumns(body), updatedAt: ctx.now })
      .where(eq(personalAutomations.id, id));
    await storeActions(tx, id, body.actions);
    emitChange(io.emit, ctx, id, before, body);
    return { ...existing, ...body, updatedAt: ctx.now.toISOString() };
  },
});

export const deletePersonalAutomation = defineCommand({
  name: 'personalAutomations.delete',
  input: z.strictObject({ id: idInput.transform((id) => id.toUpperCase()) }),
  async run(tx, ctx, { id }, io) {
    await lockOwner(tx, ctx.actor);
    const before = snapshot(await ownRule(tx, ctx.actor, id));
    await tx.delete(personalAutomations).where(eq(personalAutomations.id, id));
    emitChange(io.emit, ctx, id, before, null);
  },
});
