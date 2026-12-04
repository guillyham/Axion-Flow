// A task's history with its chain, for Registro's tree view (spec §21, §22): the log entries of
// every chain task the reader can see, merged oldest first, plus what the tree needs to draw them
// (which task is the trunk, where each follow-up branches off, which stages are deliveries).
import { z } from 'zod';
import { stageTimeBehaviours } from './board.js';
import { taskLogEntryResponse } from './task-log.js';

/** `GET /tasks/:number/history`: `chain=true` adds the task's chain; otherwise the task alone. */
export const taskHistoryQuery = z.object({
  chain: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

/**
 * A task of the chain. `parentNumber`: the task whose delivery offers this one (the main task for
 * the first follow-up, the follow-up before it for the others); null for the main task, and when
 * that task is not one the reader can see.
 */
export const historyTaskResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  parentNumber: z.number().int().nullable(),
  isDone: z.boolean(),
});
export type HistoryTaskResponse = z.infer<typeof historyTaskResponse>;

/** The chain's next follow-up, still to be created, offered once `parentNumber` is delivered. */
export const historyPendingResponse = z.object({
  id: z.string(),
  title: z.string(),
  typeName: z.string(),
  parentNumber: z.number().int(),
});
export type HistoryPendingResponse = z.infer<typeof historyPendingResponse>;

/**
 * A stage a move went to or from. Its kind always shows (it tells a delivery from a reopening);
 * its name is null on a board the reader cannot see.
 */
export const historyStageResponse = z.object({
  id: z.string(),
  name: z.string().nullable(),
  timeBehaviour: z.enum(stageTimeBehaviours),
  isAborted: z.boolean(),
});
export type HistoryStageResponse = z.infer<typeof historyStageResponse>;

/** A log entry and the task it happened to. */
export const historyEntryResponse = taskLogEntryResponse.extend({
  taskNumber: z.number().int(),
});
export type HistoryEntryResponse = z.infer<typeof historyEntryResponse>;

/**
 * `mainNumber`: the trunk, the chain's main task (the task itself outside a chain); null when the
 * reader cannot see the main task. `tasks`: the chain's tasks the reader sees, the main task
 * first, then the follow-ups in chain order. `boards`: the boards moves went between that the
 * reader sees. `items`: oldest first.
 */
export const taskHistoryResponse = z.object({
  mainNumber: z.number().int().nullable(),
  tasks: z.array(historyTaskResponse),
  pending: z.array(historyPendingResponse),
  stages: z.array(historyStageResponse),
  boards: z.array(z.object({ id: z.string(), name: z.string() })),
  items: z.array(historyEntryResponse),
});
export type TaskHistoryResponse = z.infer<typeof taskHistoryResponse>;
