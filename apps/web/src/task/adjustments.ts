// "Histórico de ajustes desta tarefa" (Ajustar tempo): the time people added or took off by hand,
// newest first. It is read from the task's log (`time_entry.added` with source manual), which
// already says who and when (spec §24), so the dialog needs no request of its own.
import type { TaskLogEntryResponse } from '@rr/shared';

export type TimeAdjustment = {
  id: string;
  at: string;
  actorName: string;
  minutes: number;
  workedOn?: string;
};

type AddedTime = { source?: string; durationSeconds?: number; workedOn?: string };

export function timeAdjustments(log: readonly TaskLogEntryResponse[]): TimeAdjustment[] {
  const adjustments: TimeAdjustment[] = [];
  for (const entry of log) {
    if (entry.type !== 'time_entry.added') continue;
    const after = (entry.data.after ?? {}) as AddedTime;
    if (after.source !== 'manual') continue;
    adjustments.push({
      id: entry.id,
      at: entry.at,
      actorName: entry.actor?.name ?? '',
      minutes: Math.round((after.durationSeconds ?? 0) / 60),
      ...(after.workedOn === undefined ? {} : { workedOn: after.workedOn }),
    });
  }
  return adjustments.sort((a, b) => b.at.localeCompare(a.at));
}
