// Regression (owner request 2026-12-09, docs/reports/2026-12-09-teams-load.md): Equipes was made
// faster by finding open, counting and done tasks through their stages' ids and an index, by
// reading titles for the listed tasks alone, and by reading each task's last move from an index of
// the moves. None of that may change an answer. On a generated company with sprints, deliveries
// and people in several teams, every person's numbers here are compared, for each kind of viewer,
// with plain joins written the way the overview's queries were written before.
import { boardStages, events, taskAssignees, tasks, visibleTasks, type Db } from '@rr/db';
import { OVERVIEW_LIST_LIMIT, type Actor } from '@rr/shared';
import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { userActor } from '../commands/users.js';
import { buildTestApp, type TestApp } from '../test/helpers.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import { TINY_SCALE } from '../test/scale/scale-sizes.js';
import {
  readTeamOverviewCapacity,
  readTeamOverviewList,
  readTeamOverviewTasks,
} from './team-overview-read.js';

const DAY_MS = 24 * 60 * 60 * 1000;

let t: TestApp;
let world: ScaleWorld;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, TINY_SCALE);
}, 120_000);
afterAll(async () => t?.close());

async function actorOf(persona: keyof ScaleWorld['personas']): Promise<Actor> {
  const { id } = world.personas[persona];
  const { rows } = await t.db.$client.query<{ role: 'member' }>(
    'SELECT role FROM users WHERE id = $1',
    [id],
  );
  return userActor({ id, companyId: world.companyId, role: rows[0]!.role });
}

/** The newest move of the task, the plain way: its history, filtered by type. */
function lastMovePlain() {
  return sql<Date | null>`(select max(${events.occurredAt}) from ${events}
    where ${events.entityId} = ${tasks.id} and ${events.type} = 'task.moved')`;
}

/** Each person's tasks in stages matching `stage`, as plain joins with `board_stages`. */
async function plainRows(db: Db, viewer: Actor, people: string[], stage: SQL) {
  return db
    .select({
      userId: taskAssignees.userId,
      number: tasks.number,
      title: tasks.title,
      isUrgent: tasks.isUrgent,
      desiredDueAt: tasks.desiredDueAt,
      estimateMinutes: tasks.estimateMinutes,
      enteredStageAt: tasks.enteredStageAt,
      movedAt: sql<string>`coalesce(${lastMovePlain()}, ${tasks.createdAt})`,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(and(inArray(taskAssignees.userId, people), stage, visibleTasks(db, viewer)));
}

type PlainRow = Awaited<ReturnType<typeof plainRows>>[number];

/** A person's list as the overview sends it: first tasks by number, and the full count. */
function listOf(rows: PlainRow[]) {
  const sorted = [...rows].sort((a, b) => a.number - b.number);
  return {
    tasks: sorted.slice(0, OVERVIEW_LIST_LIMIT).map((row) => ({
      number: row.number,
      title: row.title,
      isUrgent: row.isUrgent,
      desiredDueAt: row.desiredDueAt?.toISOString() ?? null,
    })),
    count: rows.length,
  };
}

test.each(['admin', 'manager', 'member', 'follower'] as const)(
  'as %s, Equipes counts and lists the same tasks as plain joins do',
  async (persona) => {
    const viewer = await actorOf(persona);
    const now = new Date();
    const answer = await readTeamOverviewTasks(t.db, viewer, now);
    const people = answer.people.map((person) => person.userId);
    expect(people.length).toBeGreaterThan(0);
    const open = await plainRows(t.db, viewer, people, ne(boardStages.timeBehaviour, 'done'));
    const counting = await plainRows(
      t.db,
      viewer,
      people,
      eq(boardStages.timeBehaviour, 'counting'),
    );
    const since = new Date(now.getTime() - 7 * DAY_MS);
    const delivered = (
      await plainRows(t.db, viewer, people, eq(boardStages.timeBehaviour, 'done'))
    ).filter((row) => row.enteredStageAt >= since && new Date(row.movedAt) >= since);

    let listed = 0;
    for (const person of answer.people) {
      const own = (rows: PlainRow[]) => rows.filter((row) => row.userId === person.userId);
      const assigned = listOf(own(open));
      // The counts come with the tasks part; each list when its count is opened.
      const assignedList = await readTeamOverviewList(t.db, viewer, person.userId, 'assigned', now);
      expect(assignedList.tasks, person.userId).toEqual(assigned.tasks);
      expect(assignedList.count).toBe(assigned.count);
      expect(person.assignedCount).toBe(assigned.count);
      expect(person.lateCount).toBe(
        own(open).filter((row) => row.desiredDueAt !== null && row.desiredDueAt < now).length,
      );
      expect(person.urgentCount).toBe(own(open).filter((row) => row.isUrgent).length);
      const deliveries = listOf(own(delivered));
      const deliveredList = await readTeamOverviewList(
        t.db,
        viewer,
        person.userId,
        'delivered',
        now,
      );
      expect(deliveredList.tasks).toEqual(deliveries.tasks);
      expect(deliveredList.count).toBe(deliveries.count);
      expect(person.deliveredCount).toBe(deliveries.count);
      // What they are on now: the counting task that went into its stage last.
      const current = own(counting).sort(
        (a, b) =>
          new Date(b.movedAt).getTime() - new Date(a.movedAt).getTime() || b.number - a.number,
      )[0];
      expect(person.workingOn?.number ?? null).toBe(current?.number ?? null);
      listed += assigned.count + deliveries.count;
    }
    // The company must give every viewer something to compare, or this proves nothing.
    if (persona !== 'follower') expect(listed).toBeGreaterThan(0);
  },
  60_000,
);

test.each(['admin', 'manager', 'member'] as const)(
  'as %s, the week bars add up the same estimates as a plain join does',
  async (persona) => {
    const viewer = await actorOf(persona);
    const answer = await readTeamOverviewCapacity(t.db, viewer, new Date());
    const weeks = answer.people.filter((person) => person.availability?.period === 'week');
    expect(weeks.length).toBeGreaterThan(0);
    const open = await plainRows(
      t.db,
      viewer,
      weeks.map((person) => person.userId),
      ne(boardStages.timeBehaviour, 'done'),
    );
    for (const person of weeks) {
      const minutes = open
        .filter((row) => row.userId === person.userId)
        .reduce((sum, row) => sum + (row.estimateMinutes ?? 0), 0);
      expect(person.availability!.allocatedMinutes, person.userId).toBe(minutes);
    }
  },
  60_000,
);
