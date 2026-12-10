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

/** A person's tasks on the Equipes overview: what they are on now, Abertas and Entregues. */
export const overviewPersonTasksResponse = z.object({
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
  assigned: z.array(overviewTaskResponse),
  assignedCount: z.number().int(),
  lateCount: z.number().int(),
  urgentCount: z.number().int(),
  delivered: z.array(overviewTaskResponse),
  deliveredCount: z.number().int(),
});
export type OverviewPersonTasksResponse = z.infer<typeof overviewPersonTasksResponse>;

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

/** `GET /teams/overview/tasks`: each person's tasks, once per person. */
export const teamOverviewTasksResponse = z.object({
  people: z.array(overviewPersonTasksResponse),
});
export type TeamOverviewTasksResponse = z.infer<typeof teamOverviewTasksResponse>;
