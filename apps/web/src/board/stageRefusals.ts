// What "Nova coluna" and "Editar coluna" say when the server refuses a stage change: the refusals
// people can understand get their own pt-BR sentence (`stage_fixed` says why in
// `details.reason`, apps/api/src/commands/boards.ts); anything else, the server's message.
import type { TFunction } from 'i18next';
import { ApiError } from '../api.js';

const STAGE_FIXED_REASONS = [
  'backlog_fixed',
  'done_stages_last',
  'last_done_stage',
  'last_open_stage',
] as const;

function reasonOf(details: unknown): string | null {
  if (typeof details !== 'object' || details === null || !('reason' in details)) return null;
  const { reason } = details as { reason: unknown };
  return typeof reason === 'string' ? reason : null;
}

/** Whether the server refused an aborted stage that is not done (a 400 on `isAborted`). */
function isAbortedNotDone(error: ApiError): boolean {
  if (error.code !== 'validation') return false;
  const issues = (error.details as { issues?: { path?: unknown }[] } | undefined)?.issues ?? [];
  return issues.some((issue) => issue.path === 'isAborted');
}

/** The pt-BR sentence for a refusal people can understand; null for anything else. */
export function knownStageRefusal(t: TFunction, error: Error): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'stage_fixed') {
    const reason = reasonOf(error.details);
    const known = STAGE_FIXED_REASONS.find((item) => item === reason);
    if (known) return t(`stageRefusal.${known}`);
  }
  if (isAbortedNotDone(error)) return t('stageRefusal.aborted_not_done');
  return null;
}

export function stageRefusalText(t: TFunction, error: Error): string {
  return knownStageRefusal(t, error) ?? t('stageRefusal.other', { message: error.message });
}
