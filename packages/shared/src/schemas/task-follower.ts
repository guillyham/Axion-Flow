// Seguidores: who follows a task (`/tasks/:number/followers`) and who may be offered as one
// (`/people/followable`). Any active person of the company may follow a task; following lets
// them read it even without its board (packages/db/src/visibility.ts).
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';
import { taskNumberParams } from './task.js';

/** One person following the task. */
export const taskFollowerResponse = z.object({
  userId: z.string(),
  name: z.string(),
  /** When they started following. */
  followedAt: isoDateTime,
  /** "Pode editar": the task's owner lets them edit the task without seeing its board. */
  canEdit: z.boolean(),
});
export type TaskFollowerResponse = z.infer<typeof taskFollowerResponse>;

/**
 * `GET /tasks/:number/followers`: oldest follow first. `canGrantEdit`: whether the reader may give
 * or take "pode editar" (the task's creator, its board's admins, company admins).
 */
export const taskFollowersResponse = z.object({
  items: z.array(taskFollowerResponse),
  canGrantEdit: z.boolean(),
});
export type TaskFollowersResponse = z.infer<typeof taskFollowersResponse>;

/** `POST /tasks/:number/followers`. */
export const addTaskFollowerBody = z.strictObject({ userId: idInput });
export type AddTaskFollowerBody = z.infer<typeof addTaskFollowerBody>;

/** `DELETE /tasks/:number/followers/:userId` and `PATCH` the same path. */
export const taskFollowerParams = taskNumberParams.extend({ userId: idInput });

/** `PATCH /tasks/:number/followers/:userId`: give or take "pode editar". */
export const setTaskFollowerEditBody = z.strictObject({ canEdit: z.boolean() });
export type SetTaskFollowerEditBody = z.infer<typeof setTaskFollowerEditBody>;

/** One person who may be offered as a follower. */
export const followablePersonResponse = z.object({ id: z.string(), name: z.string() });

/** `GET /people/followable`: every active person of the company, by name. */
export const followablePeopleResponse = z.object({ items: z.array(followablePersonResponse) });
export type FollowablePeopleResponse = z.infer<typeof followablePeopleResponse>;
