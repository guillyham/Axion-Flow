// The task log, the "Registro" tab (spec §21): a read-only view of the task's rows in `events`.
import { z } from 'zod';
import { isoDateTime } from './common.js';

/**
 * One thing that happened to the task. `type` is the event type (`task.moved`, …), except for a
 * comment copied across a chain, which shows as `comment.copied` on both tasks. `data` is the
 * event's payload, trimmed where it would say more than the log should (no comment text, no
 * storage keys). `actor` is null when something other than a person did it.
 */
export const taskLogEntryResponse = z.object({
  id: z.string(),
  at: isoDateTime,
  actor: z.object({ id: z.string(), name: z.string() }).nullable(),
  type: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type TaskLogEntryResponse = z.infer<typeof taskLogEntryResponse>;
