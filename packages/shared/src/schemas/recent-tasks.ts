// Tarefas recentes: the tasks a person opened last, newest first (`GET /me/recent-tasks`), for the
// clock in the top bar. Each person's own; nobody reads anyone else's.
import { z } from 'zod';

/** How many tasks each person's list keeps: opening one more drops the oldest. */
export const RECENT_TASKS_KEPT = 30;

export const recentTaskResponse = z.object({
  number: z.number().int(),
  /** Today's title, not the one it had when it was opened. */
  title: z.string(),
  boardName: z.string(),
  stageName: z.string(),
  /** In one of its board's delivery stages. */
  isDelivered: z.boolean(),
  /** The task type's colour, for the bar beside the entry; null when it has none. */
  typeColor: z.string().nullable(),
  /** When the person last opened it (UTC, ISO 8601). */
  openedAt: z.string(),
});
export type RecentTaskResponse = z.infer<typeof recentTaskResponse>;

export const recentTasksResponse = z.object({
  items: z.array(recentTaskResponse).max(RECENT_TASKS_KEPT),
});
export type RecentTasksResponse = z.infer<typeof recentTasksResponse>;
