// A refused stale save keeps both the person's draft and the current saved field values.
import type { UpdateTaskBody } from '@rr/shared';
import { ApiError } from '../api.js';
import type { EditValues } from './taskEditMerge.js';

export type TaskEditConflict = {
  changes: UpdateTaskBody;
  current: Record<string, unknown> & { version: string };
  base?: EditValues;
};

export function taskEditConflict(error: unknown, changes: UpdateTaskBody): TaskEditConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const current = (error.details as { current?: unknown } | undefined)?.current;
  if (
    current === null ||
    typeof current !== 'object' ||
    !('version' in current) ||
    typeof current.version !== 'string'
  )
    return null;
  return { changes, current: current as TaskEditConflict['current'] };
}
