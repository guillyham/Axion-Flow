// How the project pages write their numbers (Empresa › Projetos): whole hours ("326/339h"), Progresso (worked against the estimate, past 100% when it ran over), the
// share bars of Estatísticas, and the "1-24 de 737" of a numbered page.

/** Whole hours, for "326/339h". */
export function wholeHours(seconds: number): number {
  return Math.floor(Math.max(0, seconds) / 3600);
}

/**
 * Time worked as a percent of the estimate, rounded; not capped, so a task that ran over reads
 * "130%". None for a task without an estimate (or an ongoing one, which never has one).
 */
export function progressPercent(
  workedSeconds: number,
  estimateMinutes: number | null,
): number | null {
  if (!estimateMinutes) return null;
  return Math.round((workedSeconds / 60 / estimateMinutes) * 100);
}

/** The bar's colour: green up to 60%, amber up to 100%, red past it (spent more than estimated). */
export type ProgressLevel = 'on-track' | 'near' | 'over';

export function progressLevel(percent: number): ProgressLevel {
  if (percent > 100) return 'over';
  if (percent > 60) return 'near';
  return 'on-track';
}

/** `part` of `whole` in percent, rounded; 0 when there is no whole. */
export function sharePercent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 100);
}

/** The rows a numbered page shows: "1-24 de 737". An empty list shows "0 de 0". */
export type PageRange = { first: number; last: number; total: number };

export function pageRange(page: number, pageSize: number, total: number): PageRange {
  if (total === 0) return { first: 0, last: 0, total: 0 };
  const first = (page - 1) * pageSize + 1;
  return { first, last: Math.min(total, page * pageSize), total };
}

/** How many pages `total` rows make; at least one, so an empty list still has its page 1. */
export function pageCount(pageSize: number, total: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Each day's height in the Atividade bar, 0 to 1 of the busiest day; all 0 with no time. */
export function activityHeights(secondsByDay: readonly number[]): number[] {
  const busiest = Math.max(0, ...secondsByDay);
  if (busiest === 0) return secondsByDay.map(() => 0);
  return secondsByDay.map((seconds) => Math.max(0, seconds) / busiest);
}
