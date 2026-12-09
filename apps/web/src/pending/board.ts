// The board's data that has no backend yet: checklists, card alerts (blocked-column rules), the
// timer's auto-pause reason, followers and reviewers as filters, saved views and the sprint
// report. (Tags, clients, estimates and delivery dates now come from the API: TaskCardResponse and
// board/doneColumns.ts.)
//
// It arrives later from our own API, filled by the Runrun.it import. Connecting it means
// replacing this module: every function keeps its signature and starts returning the real data.
// Until then each answers the empty state (no tags, no estimate), so the board shows every
// control the Fluxo prototype has, empty, in its place. Nothing here is sample data, and nothing
// is ever written to the database from here.
import type { TaskCardResponse } from '@rr/shared';

/** A board rule that holds the task where it is ("Não pode sair daqui: falta o Changelog"). */
export type TaskAlert = { id: string; message: string };

export type ChecklistProgress = { done: number; total: number };

export type Choice = { id: string; name: string };

/** The filter sidebar's fields that have no data yet (the others filter the board for real). */
export type PendingFilterField =
  | 'reviewer'
  | 'followers'
  | 'timer'
  | 'origin'
  | 'requirements'
  | 'estimate'
  | 'worked'
  | 'versusEstimate'
  | 'adjustments'
  | 'situation'
  | 'subtasks'
  | 'attachments'
  | 'changelog';

export type SavedView = { id: string; name: string };

export function taskChecklist(_task: TaskCardResponse): ChecklistProgress {
  return { done: 0, total: 0 };
}

/** The rules that block the task from leaving its column; the card's ⚠ counts them. */
export function taskAlerts(_task: TaskCardResponse): readonly TaskAlert[] {
  return [];
}

/** Why the task's timer stopped by itself ("você deu play na outra tarefa"), if it did. */
export function taskAutoPauseReason(_task: TaskCardResponse): string | null {
  return null;
}

/** What a pending filter field offers besides "Qualquer…". */
export function filterChoices(_field: PendingFilterField): readonly Choice[] {
  return [];
}

export function savedViews(_boardId: string): readonly SavedView[] {
  return [];
}
export function saveView(_boardId: string): void {}

/** The sprint's report of what was delivered ("Ver as 14 no relatório do sprint"). */
export function openSprintReport(_boardId: string): void {}
