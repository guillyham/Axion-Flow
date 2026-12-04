// Whether a card's due date has passed (blk-dark.html: a late task's date chip is red, an icon
// with "Atrasada 2 dias" as its name). Counted in calendar days on the person's clock: a task due
// at 9:00 today is not late yet at 15:00, only from tomorrow.

const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Whole calendar days since the due day, or 0 when it is today or still ahead. */
export function daysLate(dueIso: string, now: Date): number {
  const dueDay = startOfDay(new Date(dueIso));
  const today = startOfDay(now);
  if (dueDay >= today) return 0;
  return Math.round((today.getTime() - dueDay.getTime()) / DAY_MS);
}
