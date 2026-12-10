// Read models for sprint pools, individual allocation and visible assignment suggestions.
import { z } from 'zod';
import { idInput } from './common.js';
import { taskTypeWorkKinds } from './task.js';

export const sprintParticipantsBody = z.strictObject({ userIds: z.array(idInput).max(200) });
export const sprintParticipantsResponse = z.object({ userIds: z.array(z.string()) });
/**
 * `PUT /boards/:id/sprint-participants/:userId`: "Conta na capacidade do sprint". false keeps the
 * person in the sprint but leaves their hours and work out of its capacity (owner, 2026-12-04).
 */
export const sprintParticipantCapacityBody = z.strictObject({ isCountedInCapacity: z.boolean() });
export const sprintParticipantCapacityResponse = z.object({
  userId: z.string(),
  isCountedInCapacity: z.boolean(),
});

export const teamTaskTypesBody = z.strictObject({ taskTypeIds: z.array(idInput).max(200) });
export const teamTaskTypesResponse = z.object({ taskTypeIds: z.array(z.string()) });
export const capacitySuggestion = z.object({
  number: z.number(),
  title: z.string(),
  estimateMinutes: z.number(),
  isUrgent: z.boolean(),
  desiredDueAt: z.string().nullable(),
  /** The board the task is on; a week's suggestions come from every board the person sees. */
  boardName: z.string(),
  canAssign: z.boolean(),
});
/**
 * One task a person already has in the period and the minutes it takes there
 * (packages/shared/src/capacity-load.ts). Tasks of another sprint that overlaps count their share.
 * The minutes split into time already worked and work still to do, so the dialog can show both
 * (owner, 2026-12-03).
 */
export const capacityTaskLoad = z.object({
  number: z.number(),
  title: z.string(),
  boardName: z.string(),
  /** false: the task is on another sprint whose dates meet this one. */
  isOnThisBoard: z.boolean(),
  /** false: an ongoing or unestimated task, which counts only the time worked on it. */
  hasEstimate: z.boolean(),
  estimateMinutes: z.number().nullable(),
  /** false: delivered or aborted, so nothing is left to do. */
  isOpen: z.boolean(),
  /**
   * true: a step of Tarefas encadeadas not created yet that this person was picked to do
   * ("prevista"); `number` is the task whose plan holds it and `title` the step's name. Its hours
   * count here until its task exists, then the task replaces it.
   */
  isPlanned: z.boolean(),
  /** This person's time on the task at any time, inside the period or not. */
  workedMinutes: z.number(),
  /** What is left of the estimate: never below zero, 0 when delivered, null without estimate. */
  remainingMinutes: z.number().nullable(),
  /** The person worked longer than the estimate. */
  isOverEstimate: z.boolean(),
  /** Minutes the task takes from the period: `allocatedWorkedMinutes` + `allocatedRemainingMinutes`. */
  allocatedMinutes: z.number(),
  /**
   * The part of `allocatedMinutes` already worked. A sprint counts the time worked in its period;
   * a week counts the task's whole estimate, so this is the worked time up to the estimate.
   */
  allocatedWorkedMinutes: z.number(),
  /** The part of `allocatedMinutes` still to do: another sprint's task counts only its share. */
  allocatedRemainingMinutes: z.number(),
});
export const sprintParticipantCapacity = z.object({
  userId: z.string(),
  name: z.string(),
  /** false: "Conta na capacidade do sprint" is off, so the person is apart from the balance. */
  isCountedInCapacity: z.boolean(),
  capacityMinutes: z.number(),
  /** The sum of `tasks`: this period's work, never delivered history. */
  allocatedMinutes: z.number(),
  freeMinutes: z.number(),
  /** The tasks behind `allocatedMinutes`, biggest first. */
  tasks: z.array(capacityTaskLoad),
  suggestions: z.array(capacitySuggestion),
});
/** One task type's share of a sprint balance; `typeName` null is work without a type. */
export const sprintBalanceType = z.object({
  typeName: z.string().nullable(),
  /** The type's colour, as its Tipo chip shows it; null is the neutral chip. */
  color: z.string().nullable(),
  /** The type's kind of work, the colour of its share of the bar; null is none. */
  workKind: z.enum(taskTypeWorkKinds).nullable(),
  /** Test work, or work of the people apart: summed in `apartMinutes`, not in the sprint's hours. */
  isApart: z.boolean(),
  assignedMinutes: z.number(),
  unassignedMinutes: z.number(),
  plannedMinutes: z.number(),
});
/**
 * The sprint's hours as the owner counts them (2026-12-03): capacity, minus the work its people
 * have (`assignedMinutes`, their whole load in the period, planned steps picked for them
 * included), minus the work nobody has yet (`unassignedMinutes`: the board's tasks without an
 * assignee; `plannedMinutes`: steps not created yet that nobody was picked for), leaves
 * `freeMinutes`. People whose teams only do other task types (testers) are
 * in `peopleApart`, and neither their hours nor their types' work count here; nor does test work,
 * whoever has it (apps/api/src/capacity/capacity-groups.ts). That work is summed in `apartMinutes`
 * and shown, never taken from `freeMinutes`.
 */
export const sprintBalance = z.object({
  capacityMinutes: z.number(),
  assignedMinutes: z.number(),
  unassignedMinutes: z.number(),
  plannedMinutes: z.number(),
  /** Test work and the work of the people apart: assigned, unassigned and planned, summed. */
  apartMinutes: z.number(),
  freeMinutes: z.number(),
  /** The same work by task type, the biggest first, the work apart included. */
  byType: z.array(sprintBalanceType),
  peopleApart: z.array(
    z.object({
      userId: z.string(),
      name: z.string(),
      typeNames: z.array(z.string()),
      /** false: apart because "Conta na capacidade do sprint" is off, not by team types. */
      isCountedInCapacity: z.boolean(),
    }),
  ),
});
export const boardCapacityResponse = z.object({
  boardId: z.string(),
  name: z.string(),
  isSprint: z.boolean(),
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  /**
   * While the sprint runs, today (the company's day): every number below counts from it to
   * `endsOn`, so days already gone are never free time (owner, 2026-12-10). Null before the
   * sprint starts and after it ends, when they count all of its days.
   */
  countsFrom: z.string().nullable(),
  capacityMinutes: z.number().nullable(),
  estimatedMinutes: z.number(),
  freeMinutes: z.number().nullable(),
  tasksWithoutEstimate: z.number(),
  participants: z.array(sprintParticipantCapacity),
  /** null when the board is not a sprint with dates. */
  balance: sprintBalance.nullable(),
});
/**
 * A person's hours this week when no sprint runs for them (Equipes › Capacidade): Monday to
 * Sunday in the company's time zone. Without a saved work schedule the hours are the 8 h
 * Monday-to-Friday default, as in sprint pools; `hasWorkSchedule` says which it is.
 */
export const weekCapacity = z.object({
  startsOn: z.string(),
  endsOn: z.string(),
  hasWorkSchedule: z.boolean(),
  capacityMinutes: z.number(),
  allocatedMinutes: z.number(),
  freeMinutes: z.number(),
});
/**
 * The week with the tasks behind its hours, biggest first, and the Backlog tasks that fit its
 * free hours (the person's capacity dialog).
 */
export const weekCapacityWithSuggestions = weekCapacity.extend({
  tasks: z.array(capacityTaskLoad),
  suggestions: z.array(capacitySuggestion),
});
export const userCapacityResponse = z.object({
  userId: z.string(),
  sprints: z.array(boardCapacityResponse),
  /** null for bots, which never have capacity. */
  week: weekCapacityWithSuggestions.nullable(),
});
/**
 * One person's balance on the Equipes screen: the running sprints they take part in, or else the
 * current week. Negative free minutes are hours allocated above what the period holds.
 */
export const personCapacity = z.object({
  period: z.enum(['sprint', 'week']),
  /** The running sprints counted, by name; empty for the week. */
  sprintNames: z.array(z.string()),
  /**
   * The period's first and last day: for running sprints, today (the company's day) to the last
   * end, counted once, as days already gone are never free time (owner, 2026-12-10); the week's
   * Monday to Sunday. Null never comes from the API now; kept nullable for older clients.
   */
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  /** false: the hours are the 8 h Monday-to-Friday default, as nobody set a schedule. */
  hasWorkSchedule: z.boolean(),
  capacityMinutes: z.number(),
  allocatedMinutes: z.number(),
  freeMinutes: z.number(),
  /**
   * The person's time off (férias, folgas) that falls in the period, earliest first, each with
   * its own first and last day, which may lie outside the period. `capacityMinutes` already
   * leaves those days out; Equipes names them ("Férias 08/12 até 19/12", owner, 2026-12-09).
   */
  timeOff: z.array(z.object({ startsOn: z.string(), endsOn: z.string() })),
});
export type BoardCapacityResponse = z.infer<typeof boardCapacityResponse>;
export type UserCapacityResponse = z.infer<typeof userCapacityResponse>;
export type WeekCapacity = z.infer<typeof weekCapacity>;
export type WeekCapacityWithSuggestions = z.infer<typeof weekCapacityWithSuggestions>;
export type PersonCapacity = z.infer<typeof personCapacity>;
export type SprintParticipantCapacity = z.infer<typeof sprintParticipantCapacity>;
export type CapacityTaskLoad = z.infer<typeof capacityTaskLoad>;
export type CapacitySuggestion = z.infer<typeof capacitySuggestion>;
export type SprintBalance = z.infer<typeof sprintBalance>;
export type SprintBalanceType = z.infer<typeof sprintBalanceType>;
