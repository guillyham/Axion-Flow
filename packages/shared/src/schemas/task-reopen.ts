// Only open, visible and writable destinations are offered for reopening a locked-board task.
import { z } from 'zod';
export const taskReopenOptionsResponse = z.object({
  requiresBoardChange: z.boolean(),
  boards: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      stages: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
  ),
});
export type TaskReopenOptions = z.infer<typeof taskReopenOptionsResponse>;
