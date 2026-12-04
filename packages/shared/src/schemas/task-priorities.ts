// Each person's own order of their tasks: "Tarefas para mim" › Por prioridade on Eu, the copy of
// Runrun.it's per-person priority list. The API speaks task numbers, the way people see tasks;
// the database keeps task ids.
import { z } from 'zod';
import { TASK_NUMBER_MAX } from './task.js';

/**
 * The most tasks one order holds. Far above a person's open tasks; it keeps one request, one
 * event and one transaction small.
 */
export const MAX_TASK_PRIORITIES = 500;

const taskNumber = z.number().int().positive().max(TASK_NUMBER_MAX);

/** `PUT /me/task-priorities`: the whole new order, first is most important. No repeats. */
export const myTaskPrioritiesBody = z.strictObject({
  taskNumbers: z
    .array(taskNumber)
    .max(MAX_TASK_PRIORITIES)
    .refine((numbers) => new Set(numbers).size === numbers.length, 'A task appears only once'),
});
export type MyTaskPrioritiesBody = z.infer<typeof myTaskPrioritiesBody>;

/** The person's saved order, without the tasks they cannot see. */
export const myTaskPrioritiesResponse = z.object({ taskNumbers: z.array(z.number().int()) });
export type MyTaskPrioritiesResponse = z.infer<typeof myTaskPrioritiesResponse>;
