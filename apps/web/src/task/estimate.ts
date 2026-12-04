// A task's estimate as people type it (hours:minutes, "1:30", read by time/hoursInput.ts like every
// other box for an amount of time) in the new-task form and in Tempo trabalhado, and the `estimateMinutes` / `isOngoing` pair the API takes. An ongoing task
// (Contínua) has no time limit, so it is sent without an estimate.
import { TASK_ESTIMATE_MAX_MINUTES } from '@rr/shared';
import { parseHoursInput } from '../time/hoursInput.js';

/**
 * The estimate typed, in minutes: hours:minutes ("1:30", "830" is 8:30) or a bare number of hours
 * ("8"). Empty is no estimate (null); zero, minutes past 59 or more than 999h59 is 'invalid'.
 */
export function parseEstimate(text: string): number | null | 'invalid' {
  const minutes = parseHoursInput(text);
  if (minutes === null || minutes === 'invalid') return minutes;
  if (minutes > TASK_ESTIMATE_MAX_MINUTES) return 'invalid';
  return minutes;
}

/** The field's text for an estimate: "1:30", "8:00"; empty for none. */
export function formatEstimateInput(minutes: number | null): string {
  if (minutes === null) return '';
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export type EstimateChanges = { estimateMinutes: number | null; isOngoing: boolean };

/**
 * What to send for the estimate field: an ongoing task without its estimate (whatever was typed
 * stays out), else the estimate and not ongoing. null while the estimate typed is not valid.
 */
export function estimateChanges(text: string, isOngoing: boolean): EstimateChanges | null {
  if (isOngoing) return { estimateMinutes: null, isOngoing: true };
  const minutes = parseEstimate(text);
  if (minutes === 'invalid') return null;
  return { estimateMinutes: minutes, isOngoing: false };
}
