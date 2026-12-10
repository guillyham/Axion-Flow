// What imported time says about how Runrun.it counted it (spec: time reimport design, 2026-12-10).
//
// `pnpm time:reimport` brings Runrun.it's Timesheet lines: per person, task, day and stage, the
// seconds its timer counted and those typed by hand, each as an entry. The timer's carry this note,
// which the Timesheet's "Horas registradas automaticamente?" reads.

/** The note of imported time Runrun.it's timer counted. */
export const IMPORTED_TIMER_NOTE = 'Runrun.it: tempo automático';

/** Whether Runrun.it counted an imported entry with its timer rather than typed by hand. */
export function isAutomaticImport(entry: {
  startedAt: Date | string | null;
  note: string | null;
}): boolean {
  return entry.startedAt !== null || entry.note === IMPORTED_TIMER_NOTE;
}
