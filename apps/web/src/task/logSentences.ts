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

/** A comment copy, as seen from this task: sent to the main task, or received from a follow-up. */
function copied(data: Data, context: LogContext): LogSentence {
  if (data.toTaskNumber === context.taskNumber) {
    return { key: 'copiedFromFollowup', values: { number: Number(data.fromTaskNumber) } };
  }
  return { key: 'copiedToMain', values: { number: Number(data.toTaskNumber) } };
}

/**
 * A new task, made from another or not, and whether the board's chain rule gave it its follow-ups
 * (opt-in since 2026-11-29, so the log says when it was used).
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
 * since has no name left (`automationName` null).
 */
function boardRuleRan(data: Data): LogSentence {
  const rule = text(data.automationName);
  const number = data.createdTaskNumber;
  if (data.outcome === 'created' && typeof number === 'number') {
    const isIncomplete = data.skipReason === 'missing_estimate';
    return {
      key: isIncomplete ? 'boardRuleCreatedMissingEstimate' : 'boardRuleCreated',
      values: { rule, number, board: text(data.targetBoardName) },
      taskLink: number,
    };
  }
  const reason = text(data.skipReason) || 'failed';
  return { key: `boardRuleSkipped.${reason}`, values: { rule } };
}

/** Planned hours for one of the tasks a board rule will create, set or cleared. */
function plannedEstimateSet(data: Data, context: LogContext): LogSentence {
  const type = context.typeName(text(data.taskTypeId));
  if (typeof data.after !== 'number') return { key: 'plannedEstimateCleared', values: { type } };
  return { key: 'plannedEstimateSet', values: { type, hours: formatDuration(data.after) } };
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
 * The API adds the names; a board removed since has none left.
 */
function plannedTargetSet(data: Data): LogSentence {
  const rule = text(data.automationName);
  if (data.after === null) return { key: 'plannedTargetCleared', values: { rule } };
  const board = text(data.afterBoardName);
  if (board === '') return { key: 'plannedTargetSetRemovedBoard', values: { rule } };
  return { key: 'plannedTargetSet', values: { rule, board } };
}

/**
 * A project chosen on the task's Planejamento for the task one rule creates, or the choice given
 * back to the task's own project. The API adds the names; a project removed since has none left.
 */
function plannedProjectSet(data: Data): LogSentence {
  const rule = text(data.automationName);
  if (data.after === null) return { key: 'plannedProjectCleared', values: { rule } };
  const project = text(data.afterProjectName);
  if (project === '') return { key: 'plannedProjectSetRemovedProject', values: { rule } };
  return { key: 'plannedProjectSet', values: { rule, project } };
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
    case 'task.planned_target_set':
      return plannedTargetSet(data);
    case 'task.planned_project_set':
      return plannedProjectSet(data);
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
      return { key: 'cloned', values: { number: Number(data.fromNumber) } };
    case 'followup.created':
      return context.mainNumber === null
        ? { key: 'followupCreatedNoMain' }
        : { key: 'followupCreated', values: { number: context.mainNumber } };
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
      return { key: 'adjustmentDeleted', values: { delta: signedMinutes(before.durationSeconds) } };
    }
    default:
      return { key: 'other', values: { type: entry.type } };
  }
}
