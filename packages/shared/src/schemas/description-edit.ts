// Temporary ownership of one task description editor, not a change to the task's content.
import { z } from 'zod';
import { isoDateTime } from './common.js';

export const DESCRIPTION_EDIT_LEASE_MS = 90_000;
export const DESCRIPTION_EDIT_HEARTBEAT_MS = 20_000;
export const descriptionEditInput = z.strictObject({ leaseId: z.uuid() });
export const descriptionEditResponse = z.object({
  editor: z.object({ userId: z.string(), name: z.string(), expiresAt: isoDateTime }).nullable(),
});
export type DescriptionEditResponse = z.infer<typeof descriptionEditResponse>;
