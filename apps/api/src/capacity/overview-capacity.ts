// Equipes › Capacidade for the people of the overview: their running sprints when they take part
// in one (as the sprint pool counts them), else this week's hours (week-capacity.ts). Each comes
// with the person's time off in that period, whose days the hours already leave out, so the cell
// can say why they are fewer (owner, 2026-12-09: "Férias 08/12 até 19/12").
import { userTimeOff, type Db } from '@rr/db';
import type { Actor, PersonCapacity } from '@rr/shared';
import { and, asc, gte, inArray, lte } from 'drizzle-orm';
import { availabilityByUser } from './running-sprints.js';
import { peopleWithWorkSchedule, readWeekCapacities } from './week-capacity.js';

type CapacityWithoutTimeOff = Omit<PersonCapacity, 'timeOff'>;
type TimeOffPeriod = PersonCapacity['timeOff'][number];

/** Each of `people`'s Capacidade, by user id; bots and people the company lacks have none. */
export async function overviewCapacities(
  db: Db,
  actor: Actor,
  people: string[],
  now: Date,
): Promise<Map<string, PersonCapacity>> {
  const capacities = await sprintOrWeekOf(db, actor, people, now);
  const timeOff = await timeOffInPeriods(db, capacities);
  const result = new Map<string, PersonCapacity>();
  for (const [userId, capacity] of capacities)
    result.set(userId, { ...capacity, timeOff: timeOff.get(userId) ?? [] });
  return result;
}

/** The running sprints of each person who takes part in one, else their week. */
async function sprintOrWeekOf(db: Db, actor: Actor, people: string[], now: Date) {
  const [sprints, weeks, scheduled] = await Promise.all([
    availabilityByUser(db, actor, now),
    readWeekCapacities(db, actor, people, now),
    peopleWithWorkSchedule(db, people),
  ]);
  const result = new Map<string, CapacityWithoutTimeOff>();
  for (const userId of people) {
    const sprint = sprints.get(userId);
    const week = weeks.get(userId);
    if (sprint) {
      result.set(userId, { period: 'sprint', hasWorkSchedule: scheduled.has(userId), ...sprint });
    } else if (week) {
      result.set(userId, { period: 'week', sprintNames: [], ...week });
    }
  }
  return result;
}

/**
 * Each person's time off that shares at least a day with their period, earliest first, with its
 * own dates: férias from 01/12 to 19/12 read so even when the period starts on 08/12.
 */
async function timeOffInPeriods(
  db: Db,
  capacities: Map<string, CapacityWithoutTimeOff>,
): Promise<Map<string, TimeOffPeriod[]>> {
  const result = new Map<string, TimeOffPeriod[]>();
  const starts = [...capacities.values()].flatMap((capacity) => capacity.startsOn ?? []).sort();
  const ends = [...capacities.values()].flatMap((capacity) => capacity.endsOn ?? []).sort();
  if (starts.length === 0) return result;
  // Time off is history that stays, and can be planned far ahead; leave out what ended before
  // any period starts or starts after every period ends.
  const rows = await db
    .select({
      userId: userTimeOff.userId,
      startsOn: userTimeOff.startsOn,
      endsOn: userTimeOff.endsOn,
    })
    .from(userTimeOff)
    .where(
      and(
        inArray(userTimeOff.userId, [...capacities.keys()]),
        gte(userTimeOff.endsOn, starts[0]!),
        lte(userTimeOff.startsOn, ends[ends.length - 1]!),
      ),
    )
    .orderBy(asc(userTimeOff.startsOn), asc(userTimeOff.endsOn), asc(userTimeOff.id));
  for (const { userId, startsOn, endsOn } of rows) {
    const period = capacities.get(userId)!;
    if (!period.startsOn || !period.endsOn) continue;
    if (startsOn > period.endsOn || endsOn < period.startsOn) continue;
    result.set(userId, [...(result.get(userId) ?? []), { startsOn, endsOn }]);
  }
  return result;
}
