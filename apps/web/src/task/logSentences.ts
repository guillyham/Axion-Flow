// What each Registro entry says (spec §21: the task log, newest first, never editable). The API
// gives the stored event (`GET /tasks/:number/log`) with ids, not names; this turns one entry into
// a sentence: an i18n key under `taskLog.what` (or `taskLog.change` for each changed field of an
// edit) and its values. The component adds who did it and translates.
import type { TaskLogEntryResponse } from '@rr/shared';
import { formatTimerClock } from '../time/durationText.js';
import { formatDuration } from './duration.js';
import { formatAdjustment } from './timeText.js';

export type LogSentence = {
  key: string;
  values?: Record<string, string | number>;
  /** An edit: one sentence per changed field, joined after the person's name. */
  changes?: LogSentence[];
  /** A task the sentence names as a link (`<task>` in its text): the one a switch played. */
  taskLink?: number;
};

/** What the sentences need to know beyond the entry: names for ids, and this task's place. */
export type LogContext = {
  taskNumber: number;
  /** "Criar a partir desta": the task this one was made from. */
  createdFromNumber: number | null;
  /** The chain's main task, on a follow-up. */
  mainNumber: number | null;
  stageName(id: string): string;
  personName(id: string): string;
  typeName(id: string): string;
  projectName(id: string): string;
  /** A reopening's reason (`misclick`…) in words ("Clique errado"). */
  reopenReasonName(reason: string): string;
  /** A stored moment as the day it falls on. */
  day(iso: string): string;
};

type Data = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Everyone a share went to, as one phrase ("Márcio e Bia"). The log never carries its note. */
function sharedWith(data: Data, context: LogContext): string {
  const userIds = Array.isArray(data.userIds) ? data.userIds : [];
  return new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(
    userIds.map((id) => context.personName(text(id))),
  );
}

function moved(data: Data, context: LogContext): LogSentence {
  const from = text(data.fromStageId);
  const to = text(data.toStageId);
  if (from === to) return { key: 'reordered', values: { stage: context.stageName(to) } };
  return { key: 'moved', values: { from: context.stageName(from), to: context.stageName(to) } };
}

/** A finished task reopened, with the reason given in the Reabrir dialog when there was one. */
function reopened(data: Data, reasonName: (reason: string) => string): LogSentence {
  const reason = text(data.reason);
  const note = text(data.note);
  const parts = [reason === '' ? '' : reasonName(reason), note].filter((part) => part !== '');
  if (parts.length === 0) return { key: 'reopenedTask' };
  return { key: 'reopenedTaskBecause', values: { reason: parts.join(': ') } };
}

/** A task linked to this one was deleted (spec §28): which link, and the deleted task's number. */
function linkCut(data: Data): LogSentence {
  const values = { number: Number(data.deletedTaskNumber) };
  switch (data.link) {
    case 'created_from':
      return { key: 'linkCutCreatedFrom', values };
    case 'main_task':
      return { key: 'linkCutMainTask', values };
    default:
      return { key: 'linkCutFollowup', values };
  }
}

/** One changed field of an edit, by its new value. */
function fieldChange(field: string, value: unknown, context: LogContext): LogSentence | null {
  const isSet = value !== null && value !== undefined;
  switch (field) {
    case 'title':
      return { key: 'title', values: { title: text(value) } };
    case 'description':
      return { key: isSet ? 'description' : 'noDescription' };
    case 'isUrgent':
      return { key: value === true ? 'urgent' : 'notUrgent' };
    case 'typeId':
      return isSet
        ? { key: 'type', values: { type: context.typeName(text(value)) } }
        : { key: 'noType' };
    case 'projectId':
      return isSet
        ? { key: 'project', values: { project: context.projectName(text(value)) } }
        : { key: 'noProject' };
    case 'desiredStartAt':
      return isSet
        ? { key: 'start', values: { date: context.day(text(value)) } }
        : { key: 'noStart' };
    case 'desiredDueAt':
      return isSet ? { key: 'due', values: { date: context.day(text(value)) } } : { key: 'noDue' };
    default:
      return null;
  }
}

function updated(data: Data, context: LogContext): LogSentence {
  const after = (data.after ?? {}) as Data;
  const changes: LogSentence[] = [];
  for (const [field, value] of Object.entries(after)) {
    const change = fieldChange(field, value, context);
    if (change) changes.push(change);
  }
  // Only fields this screen does not name changed: still say the task was edited.
  return changes.length === 0 ? { key: 'edited' } : { key: 'updated', changes };
}

/**
 * A pause: how long the stretch was, and why it stopped when the person did not press pause. A
 * switch names the task played instead (`switchedToTaskNumber`, on events since 2026-11-29).
 */
function stopped(data: Data, context: LogContext): LogSentence {
  const pieces = Array.isArray(data.pieces) ? (data.pieces as { durationSeconds?: number }[]) : [];
  const seconds = pieces.reduce((total, piece) => total + (piece.durationSeconds ?? 0), 0);
  const values = {
    duration: formatTimerClock(seconds),
    person: context.personName(text(data.userId)),
  };
  switch (data.reason) {
    case 'switched': {
      const number = data.switchedToTaskNumber;
      if (typeof number !== 'number') return { key: 'pauseSwitched', values };
      return { key: 'pauseSwitchedTo', values: { ...values, number }, taskLink: number };
    }
    case 'stage':
      return { key: 'pauseStage', values };
    case 'unassigned':
      return { key: 'pauseUnassigned', values };
    default:
      return { key: 'pause', values };
  }
}

/** Seconds of an adjustment as Registro writes them: minutes with their sign ("+0:30"). */
function signedMinutes(seconds: unknown): string {
  return formatAdjustment(Math.round(Number(seconds ?? 0) / 60));
}

/** Time added or removed by hand, or brought by the importer. */
function added(data: Data, context: LogContext): LogSentence {
  const after = (data.after ?? {}) as Data;
  const delta = signedMinutes(after.durationSeconds);
  if (after.source === 'imported') return { key: 'importedTime', values: { delta } };
  return { key: 'adjusted', values: { delta, person: context.personName(text(after.userId)) } };
}

/** An adjustment changed: its duration from and to, or only its note or day. */
function adjustmentChanged(data: Data): LogSentence {
  const before = (data.before ?? {}) as Data;
  const after = (data.after ?? {}) as Data;
  if (before.durationSeconds === undefined) return { key: 'adjustmentEdited' };
  return {
    key: 'adjustmentChanged',
    values: {
      from: signedMinutes(before.durationSeconds),
      to: signedMinutes(after.durationSeconds),
    },
  };
}

/**
 * A comment copy, as seen from this task: sent to the main task, or received from a follow-up.
 * The API leaves out the number of the other task when the reader does not see it.
 */
function copied(data: Data, context: LogContext): LogSentence {
  if (data.toTaskNumber === context.taskNumber) {
    const from = data.fromTaskNumber;
    if (typeof from !== 'number') return { key: 'copiedFromHiddenFollowup' };
    return { key: 'copiedFromFollowup', values: { number: from } };
  }
  const to = data.toTaskNumber;
  if (typeof to !== 'number') return { key: 'copiedToHiddenMain' };
  return { key: 'copiedToMain', values: { number: to } };
}

/**
 * A new task, made from another or not, and whether the board's chain rule gave it its follow-ups
 * ("Seguir a automação" can be turned off, so the log says when it was used).
 */
function created(data: Data, context: LogContext): LogSentence {
  const boardRule = data.boardAutomation as { name?: unknown; boardName?: unknown } | undefined;
  if (boardRule && context.createdFromNumber !== null) {
    const number = context.createdFromNumber;
    return {
      key: 'createdByBoardRule',
      values: { rule: text(boardRule.name), board: text(boardRule.boardName), number },
      taskLink: number,
    };
  }
  const withRule = data.appliedChainRule === true;
  if (context.createdFromNumber === null) {
    return { key: withRule ? 'createdWithChainRule' : 'created' };
  }
  const values = { number: context.createdFromNumber };
  return { key: withRule ? 'createdFromWithChainRule' : 'createdFrom', values };
}

/**
 * A move into a column whose rules were not met, confirmed by someone allowed to (Regras de
 * colunas, user request 2026-11-29): the column and the extensions that were missing (".sql").
 */
function columnRulesBypassed(data: Data, context: LogContext): LogSentence {
  const rules = Array.isArray(data.rules) ? (data.rules as Data[]) : [];
  const extensions = rules.flatMap((rule) => {
    const requirement = (rule.requirement ?? {}) as Data;
    if (requirement.kind === 'description_text') return [text(requirement.text)];
    return Array.isArray(requirement.extensions) ? requirement.extensions.map(text) : [];
  });
  return {
    key: 'columnRulesBypassed',
    values: { stage: context.stageName(text(data.stageId)), missing: extensions.join(', ') },
  };
}

/**
 * A board rule ran from this task ("Criar em outro quadro", docs/design/automations/
 * cross-board-chain.md): the task it created and where, or why it created nothing. A rule deleted
 * since has no name left (`automationName` null). The API leaves out the created task's number
 * and the board's name when the reader does not see them.
 */
function boardRuleRan(data: Data): LogSentence {
  const rule = text(data.automationName);
  const number = data.createdTaskNumber;
  if (data.outcome !== 'created') {
    const reason = text(data.skipReason) || 'failed';
    return { key: `boardRuleSkipped.${reason}`, values: { rule } };
  }
  const missing = data.skipReason === 'missing_estimate' ? 'MissingEstimate' : '';
  if (typeof number !== 'number') {
    return { key: `boardRuleCreatedHidden${missing}`, values: { rule } };
  }
  const board = text(data.targetBoardName);
  if (board === '') {
    return { key: `boardRuleCreatedNoBoard${missing}`, values: { rule, number }, taskLink: number };
  }
  return { key: `boardRuleCreated${missing}`, values: { rule, number, board }, taskLink: number };
}

/**
 * Planned hours for one of the tasks a board rule will create, set or cleared; or the step made
 * Contínua (no hours), or no longer Contínua without hours (owner, 2026-12-10).
 */
function plannedEstimateSet(data: Data, context: LogContext): LogSentence {
  const type = context.typeName(text(data.taskTypeId));
  if (typeof data.after === 'number') {
    return { key: 'plannedEstimateSet', values: { type, hours: formatDuration(data.after) } };
  }
  if (data.isOngoing === true) return { key: 'plannedStepOngoing', values: { type } };
  if (data.wasOngoing === true) return { key: 'plannedStepNotOngoing', values: { type } };
  return { key: 'plannedEstimateCleared', values: { type } };
}

/** A step of a chain as a Registro sentence compares it: its type and whether it is Contínua. */
type ChainStepOfLog = { typeId: string; isOngoing: boolean };

/** The chain items an event lists (`task.chain_set`), as steps. */
function stepsOfItems(items: unknown): ChainStepOfLog[] {
  if (!Array.isArray(items)) return [];
  return items.map((item: Data) => ({
    typeId: text(item.typeId),
    isOngoing: item.isOngoing === true,
  }));
}

/** The type ids an event lists (`task.planned_steps_set`), as steps. */
function stepsOfTypeIds(typeIds: unknown): ChainStepOfLog[] {
  if (!Array.isArray(typeIds)) return [];
  return typeIds.map((typeId) => ({ typeId: text(typeId), isOngoing: false }));
}

/**
 * What changed in a chain (owner, 2026-12-10: steps removed, added, moved or made Contínua on one
 * task): one step added or removed, the new order, one step made Contínua or not, or else the whole
 * new list.
 */
function chainChanged(
  before: ChainStepOfLog[],
  after: ChainStepOfLog[],
  context: LogContext,
): LogSentence {
  const typesOf = (steps: ChainStepOfLog[]) => steps.map((step) => step.typeId.toUpperCase());
  const beforeTypes = typesOf(before);
  const afterTypes = typesOf(after);
  const added = after.filter((step) => !beforeTypes.includes(step.typeId.toUpperCase()));
  const removed = before.filter((step) => !afterTypes.includes(step.typeId.toUpperCase()));
  const names = (steps: ChainStepOfLog[]) =>
    steps.map((step) => context.typeName(step.typeId)).join(', ');

  if (added.length === 1 && removed.length === 0) {
    return { key: 'chainStepAdded', values: { type: context.typeName(added[0]!.typeId) } };
  }
  if (removed.length === 1 && added.length === 0) {
    return { key: 'chainStepRemoved', values: { type: context.typeName(removed[0]!.typeId) } };
  }
  if (added.length === 0 && removed.length === 0) {
    const flipped = after.find((step, index) => step.isOngoing !== before[index]?.isOngoing);
    const isSameOrder = beforeTypes.every((typeId, index) => typeId === afterTypes[index]);
    if (isSameOrder && flipped) {
      const key = flipped.isOngoing ? 'chainStepOngoing' : 'chainStepNotOngoing';
      return { key, values: { type: context.typeName(flipped.typeId) } };
    }
    return { key: 'chainStepsMoved', values: { steps: names(after) } };
  }
  if (after.length === 0) return { key: 'chainSetEmpty' };
  return { key: 'chainSet', values: { steps: names(after) } };
}

/** The board's chain rule was saved or deleted, and reached this task (owner, 2026-12-11). */
function chainFollowedRule(after: ChainStepOfLog[], context: LogContext): LogSentence {
  if (after.length === 0) return { key: 'chainFollowedRuleEmpty' };
  const steps = after.map((step) => context.typeName(step.typeId)).join(', ');
  return { key: 'chainFollowedRule', values: { steps } };
}

/**
 * The person planning picked for a task still to be created: one a board rule will create from
 * this task (`task.planned_assignee_set`, `plannedAssignee…`), or a step of this task's chain
 * (`followup.planned_assignee_set`, `followupAssignee…`).
 */
function plannedPerson(data: Data, context: LogContext, keyPrefix: string): LogSentence {
  const type = context.typeName(text(data.taskTypeId ?? data.typeId));
  if (typeof data.after !== 'string') return { key: `${keyPrefix}Cleared`, values: { type } };
  return { key: `${keyPrefix}Set`, values: { type, person: context.personName(data.after) } };
}

/**
 * A board chosen on the task's Planejamento for one rule, or the choice given back to the rule.
 * The API adds the names; a board removed since, or one the reader does not see, has none.
 */
function plannedTargetSet(data: Data): LogSentence {
  const rule = text(data.automationName);
  if (data.after === null) return { key: 'plannedTargetCleared', values: { rule } };
  const board = text(data.afterBoardName);
  if (board === '') return { key: 'plannedTargetSetUnnamedBoard', values: { rule } };
  return { key: 'plannedTargetSet', values: { rule, board } };
}

/**
 * A project chosen on the task's Planejamento for the task one rule creates, or the choice given
 * back to the task's own project. The API adds the names; a project removed since, or one the
 * reader does not see, has none.
 */
function plannedProjectSet(data: Data): LogSentence {
  const rule = text(data.automationName);
  if (data.after === null) return { key: 'plannedProjectCleared', values: { rule } };
  const project = text(data.afterProjectName);
  if (project === '') return { key: 'plannedProjectSetUnnamedProject', values: { rule } };
  return { key: 'plannedProjectSet', values: { rule, project } };
}

/**
 * A title planned in Tarefas encadeadas for the task one rule creates, or the task's own title
 * given back to it. The payload carries the title itself.
 */
function plannedTitleSet(data: Data): LogSentence {
  const rule = text(data.automationName);
  if (data.after === null) return { key: 'plannedTitleCleared', values: { rule } };
  return { key: 'plannedTitleSet', values: { rule, title: text(data.after) } };
}

/** The person an event's `after` names (`{ after: { userId } }`). */
function personAfter(data: Data, context: LogContext): string {
  return context.personName(text(((data.after ?? {}) as Data).userId));
}

/** The person an event's `before` names (`{ before: { userId } }`). */
function personBefore(data: Data, context: LogContext): string {
  return context.personName(text(((data.before ?? {}) as Data).userId));
}

export function logSentence(entry: TaskLogEntryResponse, context: LogContext): LogSentence {
  const { data } = entry;
  switch (entry.type) {
    case 'task.created':
      return created(data, context);
    case 'board_automation.ran':
      return boardRuleRan(data);
    case 'task.planned_estimate_set':
      return plannedEstimateSet(data, context);
    case 'task.planned_steps_set':
      return chainChanged(stepsOfTypeIds(data.before), stepsOfTypeIds(data.after), context);
    case 'task.chain_set':
      if (data.isRuleUpdate === true) return chainFollowedRule(stepsOfItems(data.after), context);
      return chainChanged(stepsOfItems(data.before), stepsOfItems(data.after), context);
    case 'task.chain_enabled_set':
      return { key: data.isEnabled === true ? 'chainEnabled' : 'chainDisabled' };
    case 'task.planned_target_set':
      return plannedTargetSet(data);
    case 'task.planned_project_set':
      return plannedProjectSet(data);
    case 'task.planned_title_set':
      return plannedTitleSet(data);
    case 'task.planned_assignee_set':
      return plannedPerson(data, context, 'plannedAssignee');
    case 'followup.planned_assignee_set':
      return plannedPerson(data, context, 'followupAssignee');
    case 'task.planned_assignee_skipped':
      return {
        key: 'plannedAssigneeSkipped',
        values: { person: context.personName(text(data.userId)) },
      };
    case 'task.cloned':
      // Without `fromNumber` when the reader does not see the task it was cloned from.
      return typeof data.fromNumber === 'number'
        ? { key: 'cloned', values: { number: data.fromNumber } }
        : { key: 'clonedFromHidden' };
    case 'followup.created':
      return context.mainNumber === null
        ? { key: 'followupCreatedNoMain' }
        : { key: 'followupCreated', values: { number: context.mainNumber } };
    case 'task.chain_linked':
      return context.mainNumber === null
        ? { key: 'chainLinkedNoMain' }
        : { key: 'chainLinked', values: { number: context.mainNumber } };
    case 'task.updated':
      return updated(data, context);
    case 'task.moved':
      return moved(data, context);
    case 'task.reopened':
      return reopened(data, context.reopenReasonName);
    case 'task.column_rules_bypassed':
      return columnRulesBypassed(data, context);
    case 'task.assigned':
      return { key: 'assigned', values: { person: context.personName(text(data.userId)) } };
    case 'task.unassigned':
      return { key: 'unassigned', values: { person: context.personName(text(data.userId)) } };
    case 'task.follower_added':
      return { key: 'followerAdded', values: { person: personAfter(data, context) } };
    case 'task.shared':
      return { key: 'shared', values: { people: sharedWith(data, context) } };
    case 'task.follower_removed':
      return { key: 'followerRemoved', values: { person: personBefore(data, context) } };
    case 'task.follower_edit_granted':
      return { key: 'followerEditGranted', values: { person: personAfter(data, context) } };
    case 'task.follower_edit_revoked':
      return { key: 'followerEditRevoked', values: { person: personBefore(data, context) } };
    case 'task.deleted':
      return { key: 'deleted' };
    case 'task.link_cut':
      return linkCut(data);
    case 'task.chain_round_started':
      return { key: 'roundStarted', values: { round: Number(data.round) } };
    case 'comment.copied':
      return copied(data, context);
    case 'attachment.created':
      return {
        key: data.commentId ? 'attachedWithComment' : 'attached',
        values: { file: text(data.fileName) },
      };
    case 'attachment.deleted':
      return { key: 'fileDeleted' };
    case 'time_entry.started': {
      const after = (data.after ?? {}) as Data;
      return { key: 'play', values: { stage: context.stageName(text(after.stageId)) } };
    }
    case 'time_entry.stopped':
      return stopped(data, context);
    case 'time_entry.added':
      return added(data, context);
    case 'time_entry.updated':
      return adjustmentChanged(data);
    case 'time_entry.deleted': {
      const before = (data.before ?? {}) as Data;
      const delta = signedMinutes(before.durationSeconds);
      // `pnpm time:reimport` replaces imported time with Runrun.it's work periods.
      if (data.source === 'imported') return { key: 'importedTimeReplaced', values: { delta } };
      return { key: 'adjustmentDeleted', values: { delta } };
    }
    default:
      return { key: 'other', values: { type: entry.type } };
  }
}
