// What imported time says about how Runrun.it counted it (spec: time reimport design, 2026-12-10).
//
// `pnpm time:reimport` brings Runrun.it's timer periods with their clock times, its typed entries
// without, and, where the periods did not add up to Runrun.it's day report, one timer total for
// the day marked by this note. The Timesheet's "Horas registradas automaticamente?" reads it.

/** The note of an imported timer total for a whole day (the periods did not add up). */
export const IMPORTED_TIMER_DAY_NOTE = 'Runrun.it: tempo automático, total do dia';

/** Whether Runrun.it counted an imported entry with its timer rather than typed by hand. */
export function isAutomaticImport(entry: {
  startedAt: Date | string | null;
  note: string | null;
}): boolean {
  return entry.startedAt !== null || entry.note === IMPORTED_TIMER_DAY_NOTE;
}
