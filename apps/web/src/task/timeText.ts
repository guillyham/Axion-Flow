// How the task screen writes time: Tempo nesta tarefa
// ("4h10", the bar, "8h00", "Restam 3h50" or "Excedeu 3h30") and Ajustar tempo ("+0:30", "−0:15").

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * The numbers of Tempo nesta tarefa: always hours and minutes ("4h10", "0h00"). Below zero only
 * in Ajustar tempo's preview of a refused change ("−0h30", the minus sign of "−0:15").
 */
export function formatWorked(minutes: number): string {
  const sign = minutes < 0 ? '−' : '';
  const size = Math.abs(minutes);
  return `${sign}${Math.floor(size / 60)}h${pad(size % 60)}`;
}

/** How full the bar is, 0 to 100; empty without an estimate. */
export function workedPercent(workedMinutes: number, estimateMinutes: number | null): number {
  if (!estimateMinutes) return 0;
  return Math.min(100, Math.round((workedMinutes / estimateMinutes) * 100));
}

/** From this share of the estimate on, the bar warns that it is close. */
const NEAR_ESTIMATE = 0.8;

export type WorkedStanding = 'within' | 'near' | 'over';

/** The bar's colour: whether the time worked is within, near (80% on) or past the estimate. */
export function workedStanding(
  workedMinutes: number,
  estimateMinutes: number | null,
): WorkedStanding {
  if (!estimateMinutes) return 'within';
  if (workedMinutes > estimateMinutes) return 'over';
  return workedMinutes >= estimateMinutes * NEAR_ESTIMATE ? 'near' : 'within';
}

/** Where the time worked stands against the estimate: what is left, or how far past it. */
export type EstimateStanding = { kind: 'left' | 'over'; minutes: number };

/** "Restam 3h50" or, past the estimate, "Excedeu 3h30"; null without an estimate. */
export function estimateStanding(
  workedMinutes: number,
  estimateMinutes: number | null,
): EstimateStanding | null {
  if (!estimateMinutes) return null;
  if (workedMinutes > estimateMinutes) {
    return { kind: 'over', minutes: workedMinutes - estimateMinutes };
  }
  return { kind: 'left', minutes: estimateMinutes - workedMinutes };
}

/** One adjustment in the history, with its sign ("+0:30", "−0:15", a real minus sign). */
export function formatAdjustment(minutes: number): string {
  const sign = minutes < 0 ? '−' : '+';
  const size = Math.abs(minutes);
  return `${sign}${Math.floor(size / 60)}:${pad(size % 60)}`;
}

const digitsOnly = /^\d*$/;

/**
 * The adjustment typed in Ajustar tempo, in minutes with the chosen sign: null while nothing (or
 * zero) is typed, or when the minutes are past 59 or not a number.
 */
export function parseAdjustment(sign: '+' | '-', hoursText: string, minutesText: string) {
  if (!digitsOnly.test(hoursText) || !digitsOnly.test(minutesText)) return null;
  const hours = Number(hoursText || 0);
  const minutes = Number(minutesText || 0);
  if (minutes > 59) return null;
  const total = hours * 60 + minutes;
  if (total === 0) return null;
  return sign === '-' ? -total : total;
}
