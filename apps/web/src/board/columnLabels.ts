// Whether a board card shows its type and tags as named pills or as small colour dots (owner
// request 2026-12-09): a plain click on any card's pills collapses or expands every card of that
// column together; Ctrl/⌘+click (or Ctrl/⌘+Enter) changes that one card, as an exception to its
// column. Presentation only: it never edits a task.
//
// The column's choice is the person's way of looking at their board, like Organizar coluna's
// order (organizeOrder.ts), so this browser keeps it. It is not a preference on the server, as
// the open done columns are (doneColumns.ts): every preference change is a permanent
// `user.preferences_updated` event, too much history for a look toggled with a click. A one-card
// exception is a quick look and lasts until the next reload or the next plain click on the column.
import { readStorage, writeStorage } from '../browserStorage.js';

export type LabelCollapse = {
  /** The stages whose cards show their labels as dots. */
  collapsedStages: ReadonlySet<string>;
  /** Cards that look the other way from their column, as `exceptionKey`s. */
  cardExceptions: ReadonlySet<string>;
};

export const NO_COLLAPSED_LABELS: LabelCollapse = {
  collapsedStages: new Set(),
  cardExceptions: new Set(),
};

/**
 * The stage is part of the key so an exception holds only in the column it was made in: a card
 * moved to another column takes that column's look.
 */
function exceptionKey(stageId: string, taskId: string): string {
  return `${stageId}/${taskId}`;
}

export function isCardLabelsCollapsed(
  state: LabelCollapse,
  stageId: string,
  taskId: string,
): boolean {
  const columnCollapsed = state.collapsedStages.has(stageId);
  const isException = state.cardExceptions.has(exceptionKey(stageId, taskId));
  return isException ? !columnCollapsed : columnCollapsed;
}

/**
 * A plain click on a card's labels: the whole column takes the look that card changes to, and the
 * column's exceptions go, so every card in it looks the same afterwards.
 */
export function withColumnLabelsToggled(
  state: LabelCollapse,
  stageId: string,
  taskId: string,
): LabelCollapse {
  const collapse = !isCardLabelsCollapsed(state, stageId, taskId);
  const collapsedStages = new Set(state.collapsedStages);
  if (collapse) collapsedStages.add(stageId);
  else collapsedStages.delete(stageId);
  const columnPrefix = `${stageId}/`;
  const cardExceptions = new Set(
    [...state.cardExceptions].filter((key) => !key.startsWith(columnPrefix)),
  );
  return { collapsedStages, cardExceptions };
}

/** Ctrl/⌘+click on a card's labels: that card alone changes. */
export function withCardLabelsToggled(
  state: LabelCollapse,
  stageId: string,
  taskId: string,
): LabelCollapse {
  const key = exceptionKey(stageId, taskId);
  const cardExceptions = new Set(state.cardExceptions);
  if (cardExceptions.has(key)) cardExceptions.delete(key);
  else cardExceptions.add(key);
  return { collapsedStages: state.collapsedStages, cardExceptions };
}

/** The parts of a click on the labels that say what it acts on. */
type LabelsMouseEvent = { ctrlKey: boolean; metaKey: boolean };

/** Ctrl+click (⌘+click on a Mac) acts on the clicked card; any other click on its column. */
export function labelToggleScope(click: LabelsMouseEvent): 'card' | 'column' {
  return click.ctrlKey || click.metaKey ? 'card' : 'column';
}

const STORAGE_KEY = 'rr.board.collapsedLabelStages';

/** The most collapsed columns this browser keeps; the oldest choices go first. */
export const MAX_COLLAPSED_LABEL_STAGES = 200;

/** The stages whose labels this browser shows collapsed; none when nothing (valid) was saved. */
export function loadCollapsedLabelStages(): string[] {
  try {
    const stored: unknown = JSON.parse(readStorage(STORAGE_KEY) ?? '[]');
    const isStageList = Array.isArray(stored) && stored.every((entry) => typeof entry === 'string');
    return isStageList ? stored : [];
  } catch {
    return [];
  }
}

export function saveCollapsedLabelStages(stageIds: readonly string[]): void {
  writeStorage(STORAGE_KEY, JSON.stringify(stageIds.slice(-MAX_COLLAPSED_LABEL_STAGES)));
}
