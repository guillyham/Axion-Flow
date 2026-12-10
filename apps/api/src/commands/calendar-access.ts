// Who may change a calendar or a work schedule (Horários e calendário). The company's own
// holidays ask `lists.schedules_and_calendar`. A person's holidays, time off and work schedule ask
// it too, or Editar pessoas reaching that person: whoever may edit someone's details may also
// set their schedule, as before the switch existed.
import type { Db, Tx } from '@rr/db';
import type { Actor } from '@rr/shared';
import { actorCan, assertCan } from './permissions.js';

/** The company calendar: the switch alone, at no reach. */
export async function assertCanEditCompanyCalendar(db: Db | Tx, actor: Actor): Promise<void> {
  await assertCan(db, actor, 'lists.schedules_and_calendar');
}

/**
 * A person's calendar or schedule. Neither switch → the 403 of Editar pessoas, with its reach
 * when it is on but stops short of this person. Ask it after the visibility check.
 */
export async function assertCanEditCalendarOf(
  db: Db | Tx,
  actor: Actor,
  personId: string,
): Promise<void> {
  if (await actorCan(db, actor, 'lists.schedules_and_calendar')) return;
  await assertCan(db, actor, 'people.edit', { personId });
}
