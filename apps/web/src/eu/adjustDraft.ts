// What "Ajustar horas" holds before "Salvar" (eu-adj.html, spec §24): per task, the minutes added
// or taken on that day and the team and stage they belong to. Nothing is saved until the person
// saves; the dialog's summary adds the draft to the day's total as they go.

import type { DayOffReason } from './week.js';

export type TaskChange = { minutes: number; teamId: string | null; stageId: string | null };

/** Changes by task number. */
export type AdjustDraft = Readonly<Record<number, TaskChange>>;

/**
 * The draft after adding `minutes` (negative to take) to a task. `counted`: what the task already
 * has that day, since removing can never take it below zero (§24).
 */
export function addChange(
  draft: AdjustDraft,
  change: {
    taskNumber: number;
    minutes: number;
    counted: number;
    teamId: string | null;
    stageId: string | null;
  },
): AdjustDraft {
  const before = draft[change.taskNumber]?.minutes ?? 0;
  const minutes = Math.max(-change.counted, before + change.minutes);
  if (minutes === 0) return withoutChange(draft, change.taskNumber);
  return {
    ...draft,
    [change.taskNumber]: { minutes, teamId: change.teamId, stageId: change.stageId },
  };
}

export function withoutChange(draft: AdjustDraft, taskNumber: number): AdjustDraft {
  const next = { ...draft };
  delete next[taskNumber];
  return next;
}

export function totalChange(draft: AdjustDraft): number {
  return Object.values(draft).reduce((sum, change) => sum + change.minutes, 0);
}

/** How the day stands against the goal, for the summary at the top of the dialog. */
export type DayGap =
  | { kind: 'missing'; minutes: number }
  | { kind: 'beyond'; minutes: number }
  | { kind: 'met' }
  | { kind: 'timeOff' };

/** On a day of time off the day is Férias: never missing, never beyond (owner, 2026-12-10). */
export function dayGap(
  done: number,
  goal: number | null,
  offReason: DayOffReason = null,
): DayGap | null {
  if (offReason === 'timeOff') return { kind: 'timeOff' };
  if (goal === null) return null;
  if (done < goal) return { kind: 'missing', minutes: goal - done };
  if (done > goal) return { kind: 'beyond', minutes: done - goal };
  return { kind: 'met' };
}
