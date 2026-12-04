// What a column does to the tasks that arrive in it, as "Nova coluna" and "Editar coluna" offer
// it (spec §19, changed 2026-11-29): one choice that stands for the stage's time behaviour and,
// for a done stage, whether it is the aborted one ("Abortada", spec §22). Kept apart
// from the UI so it can be tested alone; the server still decides (`boards.updateStage`).
import type {
  CreateStageBody,
  StageResponse,
  StageTimeBehaviour,
  UpdateStageBody,
} from '@rr/shared';
import { isDoneStage } from './doneColumns.js';
import { foldedForSearch } from '@rr/shared';

/** The choices, in the order the select lists them: the open ones, then the delivering ones. */
export const COLUMN_KINDS = ['counting', 'paused', 'not_counting', 'done', 'aborted'] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

/** A new column goes before the done ones, where work happens, so its time counts. */
export const NEW_COLUMN_KIND: ColumnKind = 'counting';

/** The type name is the part before the translated explanation, for example "Abortada". */
export function columnKindNamed(
  name: string,
  labels: Record<ColumnKind, string>,
): ColumnKind | null {
  const wanted = foldedForSearch(name.trim());
  for (const kind of COLUMN_KINDS) {
    const label = labels[kind];
    const shortName = label.split(':')[0]!.trim();
    if (wanted === foldedForSearch(shortName) || wanted === foldedForSearch(label)) return kind;
  }
  return null;
}

type StageSettings = { timeBehaviour: StageTimeBehaviour; isAborted: boolean };

export function columnKindOf(
  stage: Pick<StageResponse, 'timeBehaviour' | 'isAborted'>,
): ColumnKind {
  if (stage.timeBehaviour === 'done' && stage.isAborted) return 'aborted';
  return stage.timeBehaviour;
}

export function stageSettingsOf(kind: ColumnKind): StageSettings {
  if (kind === 'aborted') return { timeBehaviour: 'done', isAborted: true };
  return { timeBehaviour: kind, isAborted: false };
}

export function isDeliveringKind(kind: ColumnKind): boolean {
  return stageSettingsOf(kind).timeBehaviour === 'done';
}

/**
 * `POST /boards/:id/stages` for "Nova coluna". An open column goes right before the first done
 * one, so delivered work stays at the board's end; a done column, or any column on a board
 * without done ones, goes to the end (the server's default).
 */
export function newStageBody(
  stages: readonly StageResponse[],
  name: string,
  kind: ColumnKind,
): CreateStageBody {
  const body: CreateStageBody = { name: name.trim(), ...stageSettingsOf(kind) };
  const firstDone = stages.find(isDoneStage);
  if (firstDone && !isDeliveringKind(kind)) body.before = firstDone.id;
  return body;
}

/**
 * `PATCH /stages/:id` for "Editar coluna": only the fields that change, or null when nothing
 * does. An aborted column turned open sends `isAborted: false` with its new time behaviour,
 * since the server refuses an aborted stage that is not done.
 */
export function editedStageChanges(
  stage: StageResponse,
  edited: { name: string; kind: ColumnKind },
): UpdateStageBody | null {
  const changes: UpdateStageBody = {};
  const name = edited.name.trim();
  if (name !== stage.name) changes.name = name;

  const settings = stageSettingsOf(edited.kind);
  if (settings.timeBehaviour !== stage.timeBehaviour) {
    changes.timeBehaviour = settings.timeBehaviour;
  }
  if (settings.isAborted !== stage.isAborted) {
    changes.isAborted = settings.isAborted;
  }
  return Object.keys(changes).length === 0 ? null : changes;
}

/**
 * Whether `stage` is the board's only done column: delivering needs one, so it stays done (the
 * server refuses otherwise, as it refuses removing it).
 */
export function isLastDoneStage(stages: readonly StageResponse[], stage: StageResponse): boolean {
  if (!isDoneStage(stage)) return false;
  return !stages.some((other) => other.id !== stage.id && isDoneStage(other));
}
