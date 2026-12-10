// Running sprints use the company's civil day, including both endpoints, and the viewer's board scope.
import { boards, visibleBoardIds, type Db } from '@rr/db';
import type { Actor, CivilPeriod } from '@rr/shared';
import { and, eq, lte, gte, inArray } from 'drizzle-orm';
import { participantCalendars } from './calendars.js';
import { readPeriodLoads, totalLoad, workingMinutesOf } from './person-load.js';
import { sprintParticipants } from './sprint-capacity.js';
import { companyToday } from './week-capacity.js';

export async function runningSprintBoards(db: Db, actor: Actor, now: Date) {
  const day = await companyToday(db, actor.companyId, now);
  return db
    .select()
    .from(boards)
    .where(
      and(
        eq(boards.companyId, actor.companyId),
        eq(boards.isSprint, true),
        lte(boards.sprintStartsOn, day),
        gte(boards.sprintEndsOn, day),
        inArray(boards.id, visibleBoardIds(db, actor)),
      ),
    )
    .orderBy(boards.name, boards.id);
}
/** A person's balance over the running sprints they take part in, as one period. */
export type SprintAvailability = {
  sprintNames: string[];
  startsOn: string;
  endsOn: string;
  capacityMinutes: number;
  allocatedMinutes: number;
  freeMinutes: number;
};

/**
 * Each participant's balance over their running sprints (Equipes). Parallel sprints are one stretch
 * of the person's time, from today to the last end (all contain today, so it has no gaps): its
 * hours count once, against the work of every sprint in it (capacity/person-load.ts). Adding up
 * each sprint's balance counted the same days, and the same tasks, twice. Days already gone are
 * not in it, as in the sprint's Capacidade (`countingWindow`; owner, 2026-12-10).
 */
export async function availabilityByUser(db: Db, actor: Actor, now: Date) {
  const sprintsByPerson = new Map<string, (typeof boards.$inferSelect)[]>();
  for (const board of await runningSprintBoards(db, actor, now)) {
    for (const person of await sprintParticipants(db, board.id, board.companyId))
      sprintsByPerson.set(person.id, [...(sprintsByPerson.get(person.id) ?? []), board]);
  }
  const result = new Map<string, SprintAvailability>();
  if (sprintsByPerson.size === 0) return result;
  const calendars = await participantCalendars(db, [...sprintsByPerson.keys()], actor.companyId);
  const today = await companyToday(db, actor.companyId, now);
  for (const { period, userIds } of peopleByStretch(sprintsByPerson, today)) {
    const loads = await readPeriodLoads(db, actor, {
      userIds,
      period,
      calendars,
      now,
      from: today,
    });
    for (const userId of userIds) {
      const capacityMinutes = workingMinutesOf(calendars, userId)(period);
      const allocatedMinutes = totalLoad(loads.get(userId));
      result.set(userId, {
        sprintNames: sprintsByPerson.get(userId)!.map((sprint) => sprint.name),
        ...period,
        capacityMinutes,
        allocatedMinutes,
        freeMinutes: capacityMinutes - allocatedMinutes,
      });
    }
  }
  return result;
}

/**
 * The people whose running sprints span the same days, together: their loads are read in one
 * statement per stretch instead of one per person (20 statements for a sprint of 20 people;
 * docs/reports/2026-12-03-scale-simulation.md, Equipes).
 */
function peopleByStretch(
  sprintsByPerson: Map<string, (typeof boards.$inferSelect)[]>,
  today: string,
) {
  const groups = new Map<string, { period: CivilPeriod; userIds: string[] }>();
  for (const [userId, sprints] of sprintsByPerson) {
    const period = { startsOn: today, endsOn: stretchOf(sprints).endsOn };
    const key = `${period.startsOn}/${period.endsOn}`;
    const group = groups.get(key) ?? { period, userIds: [] };
    group.userIds.push(userId);
    groups.set(key, group);
  }
  return groups.values();
}

/** The latest end of running sprints: the stretch runs from today to it. */
function stretchOf(sprints: readonly (typeof boards.$inferSelect)[]): { endsOn: string } {
  const ends = sprints.map((sprint) => sprint.sprintEndsOn!).sort();
  return { endsOn: ends[ends.length - 1]! };
}
