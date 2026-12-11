import { z } from 'zod';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';
import { personCapacity } from './sprint-capacity.js';

export const teamMemberResponse = z.object({ userId: z.string(), isManager: z.boolean() });

/** A team with the people in it. */
export const teamResponse = z.object({
  id: z.string(),
  name: z.string(),
  members: z.array(teamMemberResponse),
  /** Archived: kept with its people and boards, left out of lists of choices. */
  isArchived: z.boolean(),
  /** Locked: its boards take no new task or column, and no new board joins the team. */
  isLocked: z.boolean(),
  /** Whether any of its boards holds a task. Only for those who may manage teams. */
  hasTasks: z.boolean().optional(),
  /**
   * Whether the reader would be refused putting a person in it (`team_widens_own_reach`): they are
   * in it, and a switch of their profile reaches only their team. Only in `GET /teams`.
   */
  addingPeopleWidensOwnReach: z.boolean().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type TeamResponse = z.infer<typeof teamResponse>;

/** `POST /teams`. */
export const createTeamBody = z.strictObject({ name: nameInput });
export type CreateTeamBody = z.input<typeof createTeamBody>;

/**
 * `PATCH /teams/:id`: the fields to change, at least one. `isArchived` archives or restores;
 * `isLocked` locks or unlocks.
 */
export const updateTeamBody = z
  .strictObject({
    name: nameInput.optional(),
    isArchived: z.boolean().optional(),
    isLocked: z.boolean().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateTeamBody = z.input<typeof updateTeamBody>;

/** `DELETE /teams/:id/members/:userId` path parameters. */
export const teamMemberParams = z.object({ id: idInput, userId: idInput });

/** `POST /teams/:id/members`. */
export const addTeamMemberBody = z.strictObject({
  userId: idInput,
  isManager: z.boolean().default(false),
});
export type AddTeamMemberBody = z.input<typeof addTeamMemberBody>;

export const addedTeamMemberResponse = z.object({
  teamId: z.string(),
  userId: z.string(),
  isManager: z.boolean(),
});
export type AddedTeamMemberResponse = z.infer<typeof addedTeamMemberResponse>;

/** A task as the Equipes overview lists it under a count: enough to show and open it. */
export const overviewTaskResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  isUrgent: z.boolean(),
  desiredDueAt: isoDateTime.nullable(),
});
export type OverviewTaskResponse = z.infer<typeof overviewTaskResponse>;

/**
 * One person of a team on the Equipes overview (spec §18). `workingOn`: the task they are on now,
 * or null. `assigned` (Abertas): open tasks assigned to them. `delivered`: tasks of theirs
 * delivered in the last 7 days. Only tasks the viewer can see.
 *
 * Each list holds at most `OVERVIEW_LIST_LIMIT` tasks, lowest number first; its `…Count` says how
 * many there are in all. A person can have thousands of open tasks, and sending them all made the
 * overview take 15–30 s in a company of 800,000 tasks (docs/reports/2026-12-03-scale-simulation.md).
 * `lateCount` and `urgentCount` count all their open tasks, not only the listed ones.
 */
export const OVERVIEW_LIST_LIMIT = 50;

/** A person of a team on the Equipes overview, without their tasks or capacity. */
export const overviewTeamPersonResponse = z.object({
  userId: z.string(),
  name: z.string(),
  isManager: z.boolean(),
});
export type OverviewTeamPersonResponse = z.infer<typeof overviewTeamPersonResponse>;

/**
 * A person's counts on the Equipes overview: what they are on now, and how many tasks are under
 * Abertas (with how many of them are late or urgent) and Entregues. The tasks under a count come
 * on their own when it is opened (`overviewTaskListResponse`).
 */
export const overviewPersonCountsResponse = z.object({
  userId: z.string(),
  workingOn: z
    .object({
      number: z.number().int(),
      title: z.string(),
      clientName: z.string().nullable(),
      projectName: z.string().nullable(),
      /** When the task went into the stage it is being worked in. */
      since: isoDateTime,
    })
    .nullable(),
  assignedCount: z.number().int(),
  lateCount: z.number().int(),
  urgentCount: z.number().int(),
  deliveredCount: z.number().int(),
});
export type OverviewPersonCountsResponse = z.infer<typeof overviewPersonCountsResponse>;

/** A person's tasks on the Equipes overview: their counts and the first tasks under each. */
export const overviewPersonTasksResponse = overviewPersonCountsResponse.extend({
  assigned: z.array(overviewTaskResponse),
  delivered: z.array(overviewTaskResponse),
});
export type OverviewPersonTasksResponse = z.infer<typeof overviewPersonTasksResponse>;

/** The lists under a person's counts: Abertas and Entregues. */
export const OVERVIEW_LISTS = ['assigned', 'delivered'] as const;
export type OverviewList = (typeof OVERVIEW_LISTS)[number];

/**
 * `GET /teams/overview/people/:id/assigned` (Abertas) and `…/delivered` (Entregues): the tasks
 * under one of a person's counts, asked for when the count opens (owner, 2026-12-09: a list brings
 * what it shows, when it shows it). Its first `OVERVIEW_LIST_LIMIT` tasks by number, and how many
 * there are in all.
 */
export const overviewTaskListResponse = z.object({
  tasks: z.array(overviewTaskResponse),
  count: z.number().int(),
});
export type OverviewTaskListResponse = z.infer<typeof overviewTaskListResponse>;

export const overviewPersonResponse = overviewTeamPersonResponse
  .extend({ availability: personCapacity.nullable().optional() })
  .extend(overviewPersonTasksResponse.shape);
export type OverviewPersonResponse = z.infer<typeof overviewPersonResponse>;

/** `GET /teams/overview`: the teams the viewer sees, not archived, by name, people by name. */
export const teamOverviewResponse = z.object({
  teams: z.array(
    z.object({ id: z.string(), name: z.string(), people: z.array(overviewPersonResponse) }),
  ),
});
export type TeamOverviewResponse = z.infer<typeof teamOverviewResponse>;

/*
 * The overview in three parts, so Equipes draws its teams and people at once and fills in each
 * person's capacity and tasks as they arrive (2026-12-09: the whole screen waited on the slowest
 * count). Each part lists the same people `GET /teams/overview` does.
 */

/** `GET /teams/overview/people`: the teams and their people, quick to read. */
export const teamOverviewPeopleResponse = z.object({
  teams: z.array(
    z.object({ id: z.string(), name: z.string(), people: z.array(overviewTeamPersonResponse) }),
  ),
});
export type TeamOverviewPeopleResponse = z.infer<typeof teamOverviewPeopleResponse>;

/** `GET /teams/overview/capacity`: each person's Capacidade, once per person. */
export const teamOverviewCapacityResponse = z.object({
  people: z.array(
    z.object({ userId: z.string(), availability: personCapacity.nullable().optional() }),
  ),
});
export type TeamOverviewCapacityResponse = z.infer<typeof teamOverviewCapacityResponse>;

/**
 * `GET /teams/overview/tasks`: each person's counts, once per person. Without the tasks under
 * them: for an administrator of 61,000 tasks those were 6,400 tasks, 777 KB, that nobody had
 * opened (docs/reports/2026-12-09-teams-load.md).
 */
export const teamOverviewTasksResponse = z.object({
  people: z.array(overviewPersonCountsResponse),
});
export type TeamOverviewTasksResponse = z.infer<typeof teamOverviewTasksResponse>;
