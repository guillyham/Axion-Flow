// What the new-task form holds (docs/design/new-task/new-task.html, approved by the owner
// 2026-12-04; spec §22 and §26), how it starts (empty on a board and stage, or filled from a task
// for "Criar a partir desta"), when it can be saved, and the `POST /tasks` body it sends. Kept
// apart from the dialog so the rules can be tested alone. Every task belongs to a project (owner
// decision 2026-12-04, docs/features.md "Projeto obrigatório"): the dialog refuses to create one
// without, saying so under the project field, so `canSave` does not wait for it.
//
// The board's rule for the task's type gives the chain (§22, since 2026-11-28), and only when
// "Seguir a automação" is on, as it starts (owner, 2026-12-11; `applyChainRule`).
// Each step of the chain may carry its person and hours. Files, tags and followers are not in the
// body: they are sent once the task exists (useSaveNewTask).
import type { CreateTaskBody, TaskResponse, TaskTypeResponse } from '@rr/shared';
import { estimateChanges, formatEstimateInput } from '../task/estimate.js';
import {
  followupDetails,
  parseFollowupDuration,
  type FollowupEdits,
  type RuleStep,
} from './ruleChain.js';

export type NewTaskForm = {
  title: string;
  /** Where the task goes; the board the form was opened from until changed. null: cleared. */
  boardId: string | null;
  /** The column the form was opened from; null: the board's Backlog. */
  stageId: string | null;
  typeId: string | null;
  projectId: string | null;
  /** The rich-text editor's HTML; '' when empty. */
  description: string;
  assigneeIds: string[];
  isUrgent: boolean;
  desiredStartAt: string | null;
  desiredDueAt: string | null;
  /** Estimativa as typed (hours:minutes, "1:30"); '' for none. */
  estimateText: string;
  /** Contínua: no time limit, so the estimate is cleared and not sent. */
  isOngoing: boolean;
  /**
   * "Seguir a automação": the new task gets the chain of the board's rule for its type and
   * follows it. On by default; kept when the type changes, while the chain shown follows the type.
   */
  usesChainRule: boolean;
  /** What was changed on each step of the chain (title, hours, person), by the step's type. */
  followupDetails: FollowupEdits;
  /** Tags and followers, put on the task once it exists. */
  tagIds: string[];
  followerIds: string[];
};

/** Where a new task starts: W6's column "+" passes the column as `stageId`. */
export type NewTaskPreset = {
  /** Null when there is no board to start from: the form asks for one. */
  boardId: string | null;
  stageId?: string;
  /** Equipes' + opens the form with the person already as Responsável. */
  assigneeIds?: string[];
};

export function emptyForm(preset: NewTaskPreset): NewTaskForm {
  return {
    title: '',
    boardId: preset.boardId,
    stageId: preset.stageId ?? null,
    typeId: null,
    projectId: null,
    description: '',
    assigneeIds: preset.assigneeIds ?? [],
    isUrgent: false,
    desiredStartAt: null,
    desiredDueAt: null,
    estimateText: '',
    isOngoing: false,
    usesChainRule: true,
    followupDetails: {},
    tagIds: [],
    followerIds: [],
  };
}

/**
 * "Criar a partir desta" (§26): title, people, board, type, project, description and tags from
 * the task; the new task goes to that board's Backlog. Its chain comes from the board's rule,
 * unless "Seguir a automação" is turned off. An archived tag stays behind: no task may be given
 * one anew (`tasks.setTags`), so saving would fail over it (bug 2026-12-14: tags were left out).
 */
export function formFromTask(task: TaskResponse): NewTaskForm {
  return {
    ...emptyForm({ boardId: task.boardId }),
    title: task.title,
    typeId: task.typeId,
    projectId: task.projectId,
    description: task.description ?? '',
    assigneeIds: task.assignees.map((person) => person.id),
    tagIds: task.tags.filter((tag) => !tag.isArchived).map((tag) => tag.id),
  };
}

/**
 * A title and a type are required (picking the type picks the flow); the API also needs a board.
 * An estimate that cannot be read waits to be fixed.
 */
export function canSave(form: NewTaskForm): boolean {
  if (form.title.trim() === '' || form.boardId === null || form.typeId === null) return false;
  if (
    form.usesChainRule &&
    Object.values(form.followupDetails).some(
      (detail) =>
        detail.title?.trim() === '' ||
        (detail.durationText !== undefined &&
          parseFollowupDuration(detail.durationText) === 'invalid') ||
        (detail.maxDurationMinutes != null &&
          (!Number.isInteger(detail.maxDurationMinutes) ||
            detail.maxDurationMinutes <= 0 ||
            detail.maxDurationMinutes > 525600)),
    )
  )
    return false;
  return estimateChanges(form.estimateText, form.isOngoing) !== null;
}

/**
 * Whether anything was filled in since the form opened as `start`, so leaving it would lose work.
 * The board and the column do not count: they say where the form goes, and it may pick them itself.
 */
export function isDraft(form: NewTaskForm, start: NewTaskForm): boolean {
  const samePlace = { ...form, boardId: start.boardId, stageId: start.stageId };
  return JSON.stringify(samePlace) !== JSON.stringify(start);
}

/** Another board: the task goes to its Backlog, since the column belonged to the old board. */
export function withBoard(form: NewTaskForm, boardId: string | null): NewTaskForm {
  if (boardId === form.boardId) return form;
  return { ...form, boardId, stageId: null, followupDetails: {} };
}

/** Another column of the same board; null is the board's Backlog. */
export function withStage(form: NewTaskForm, stageId: string | null): NewTaskForm {
  return { ...form, stageId };
}

/** The Estimativa text a type's standard effort gives; '' when it has none (or zero, not valid). */
function standardEstimateText(types: readonly TaskTypeResponse[], typeId: string | null): string {
  const minutes = types.find((type) => type.id === typeId)?.standardEffortMinutes ?? null;
  if (minutes === null || minutes <= 0) return '';
  return formatEstimateInput(minutes);
}

/**
 * Another type. Estimativa takes the type's standard effort, but only while it is empty or still
 * holds what the previous type gave: an estimate the person typed is theirs.
 * A Contínua task has no estimate, so it gets none.
 */
export function withType(
  form: NewTaskForm,
  typeId: string | null,
  types: readonly TaskTypeResponse[],
): NewTaskForm {
  if (typeId !== form.typeId) form = { ...form, followupDetails: {} };
  if (form.isOngoing) return { ...form, typeId };
  const fromPreviousType = standardEstimateText(types, form.typeId);
  const isUntouched = form.estimateText === '' || form.estimateText === fromPreviousType;
  if (!isUntouched) return { ...form, typeId };
  return { ...form, typeId, estimateText: standardEstimateText(types, typeId) };
}

/**
 * "Criar e começar outra": the form again, empty, on the same board, column, type and project,
 * and with "Seguir a automação" as it was.
 */
export function nextForm(saved: NewTaskForm): NewTaskForm {
  return {
    ...emptyForm({ boardId: '' }),
    boardId: saved.boardId,
    stageId: saved.stageId,
    typeId: saved.typeId,
    projectId: saved.projectId,
    usesChainRule: saved.usesChainRule,
  };
}

/**
 * The form with nobody on the task nor on its steps, for someone whose Atribuir tarefas is off: the
 * server refuses a new task that names anybody, and the form gives them no way to take people off.
 */
export function withoutPeople(form: NewTaskForm): NewTaskForm {
  const details = Object.entries(form.followupDetails).map(([typeId, detail]) => [
    typeId,
    { ...detail, plannedAssigneeId: null },
  ]);
  return { ...form, assigneeIds: [], followupDetails: Object.fromEntries(details) };
}

/** The `POST /tasks` body; `createdFromNumber` links it to the task it was made from. */
export function createBody(
  form: NewTaskForm,
  createdFromNumber: number | undefined,
  chain: readonly RuleStep[] = [],
): CreateTaskBody {
  if (form.boardId === null) throw new Error('A new task needs a board');
  if (form.projectId === null) throw new Error('A new task needs a project');
  const description = form.description.trim() === '' ? null : form.description;
  const estimate = estimateChanges(form.estimateText, form.isOngoing);
  if (estimate === null) throw new Error('The estimate typed cannot be read');
  const body: CreateTaskBody = {
    boardId: form.boardId,
    title: form.title.trim(),
    typeId: form.typeId,
    projectId: form.projectId,
    description,
    assigneeIds: form.assigneeIds,
    isUrgent: form.isUrgent,
    desiredStartAt: form.desiredStartAt,
    desiredDueAt: form.desiredDueAt,
    ...estimate,
    applyChainRule: form.usesChainRule,
  };
  if (form.stageId !== null) body.stageId = form.stageId;
  if (form.usesChainRule && chain.length > 0) {
    body.followupDetails = followupDetails(chain, form.followupDetails);
  }
  if (createdFromNumber !== undefined) body.createdFromNumber = createdFromNumber;
  return body;
}
