// The board's ⚠ on the tab strip (board.dc.html "Precisam de atenção"): how many of the board's
// open tasks need attention, by reason. Counted by the server (`GET /boards/:id/task-counts`),
// since a board loads only the first cards of each column:
// - Urgentes: the urgent tasks;
// - Atrasadas: those whose due day has passed, the way a card's red date chip and the Entrega
//   filter's "Atrasada" count it (dueState.ts: due at 9:00 today is late only from tomorrow);
// - Bloqueadas: open tasks missing any applicable column requirement, counted once per task.
// Only open tasks count: a delivered task needs nothing more.
import { dateRangeParam, type TaskFilterParams } from '@rr/shared';
import { windowRange } from './filters.js';

export type BoardAlerts = { urgent: number; late: number; blocked: number };

export function alertTotal(alerts: BoardAlerts): number {
  return alerts.urgent + alerts.late + alerts.blocked;
}

/** The counts query of the urgent open tasks. */
export const URGENT_FILTERS: TaskFilterParams = { stageKind: 'open', urgent: 'true' };

/** The counts query of the late open tasks, for the person's day (the same all day). */
export function lateFilters(now: Date): TaskFilterParams {
  return { stageKind: 'open', due: dateRangeParam(windowRange('overdue', now)) };
}

/** A board's count per column, added up. */
export function countAcrossColumns(countByStage: ReadonlyMap<string, number> | undefined): number {
  let total = 0;
  for (const count of countByStage?.values() ?? []) total += count;
  return total;
}
