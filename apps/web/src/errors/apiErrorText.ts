// What the screen says when the server refuses something. The API answers in English (its
// `message`, for developers and the error registry); people read pt-BR, so every refusal is put in
// words here, from its code and details, and `api.ts` gives that text as the error's message.
// Screens that know a refusal better (stageRefusals.ts, profileErrors.ts) still say it their way.
import { refusalText, unmetDetails } from '../automations/columnRuleText.js';
import i18n from '../i18n/index.js';
import { formatFileSize } from '../task/fileSize.js';

/** Reasons a `forbidden` names in `details.reason` that have a sentence of their own. */
const KNOWN_REASONS = [
  'board_admin_only',
  'follower_only',
  'not_task_owner',
  'reopen_requires_assignment',
  'webhook_bot_sees_more',
] as const;

function detailOf(details: unknown, field: string): string | null {
  if (typeof details !== 'object' || details === null || !(field in details)) return null;
  const value = (details as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : null;
}

/** A custom report's SQL refused by PostgreSQL, or stopped at the time limit (57014). */
function reportQueryText(details: unknown): string {
  if (detailOf(details, 'sqlState') === '57014') return i18n.t('reports.custom.timedOut');
  const message = detailOf(details, 'message');
  if (message === null) return i18n.t('apiError.code.report_query_failed');
  return i18n.t('reports.custom.queryFailed', { message });
}

/** Anexos › Baixar past what one .zip holds: the limits, when the answer names them. */
function zipTooLargeText(details: unknown): string {
  const { maxFiles, maxBytes } = (details ?? {}) as { maxFiles?: unknown; maxBytes?: unknown };
  if (typeof maxFiles !== 'number' || typeof maxBytes !== 'number') {
    return i18n.t('apiError.code.zip_too_large');
  }
  return i18n.t('projects.files.zip.tooLarge', { files: maxFiles, size: formatFileSize(maxBytes) });
}

/**
 * The pt-BR text for a refusal, from `code` in the error body (or `internal` / `network`) and its
 * `details`; never the server's English. A board rule's refusal (`blocked`) keeps the rule's
 * message: the company wrote it, in pt-BR, as the reason to show.
 */
export function apiErrorText(code: string, details: unknown): string {
  if (code === 'board_locked' && detailOf(details, 'reason') === 'reopen_requires_open_board')
    return i18n.t('reopen.closedBoard');
  if (
    code === 'file_too_large' &&
    typeof details === 'object' &&
    details !== null &&
    'maxBytes' in details
  ) {
    const maxBytes = details.maxBytes;
    if (typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0)
      return i18n.t('attachments.limitExceeded', { limit: formatFileSize(maxBytes) });
  }
  if (code === 'rate_limited' && detailOf(details, 'reason') === 'uploads_per_hour') {
    const limit = (details as { limitPerHour?: unknown }).limitPerHour;
    if (typeof limit === 'number') return i18n.t('attachments.uploadsPerHour', { count: limit });
  }
  if (code === 'zip_too_large') return zipTooLargeText(details);
  if (code === 'blocked') return detailOf(details, 'message') ?? i18n.t('apiError.code.blocked');
  // Relatórios personalizados: the database's own words, which say what to fix in the SQL.
  if (code === 'report_query_failed') return reportQueryText(details);
  const unavailableReason = detailOf(details, 'reason');
  if (code === 'custom_reports_unavailable' && unavailableReason !== null) {
    const key = `reports.custom.unavailable.${unavailableReason}`;
    if (i18n.exists(key)) return i18n.t(key);
  }
  if (code === 'custom_report_sql_refused' && unavailableReason !== null) {
    const key = `reports.custom.refused.${unavailableReason}`;
    if (i18n.exists(key)) return i18n.t(key);
  }
  // Regras de colunas: say what is missing ("Para entrar em Entregue, anexe um arquivo .sql.").
  const unmet = code === 'column_requirements_unmet' ? unmetDetails(details) : null;
  if (unmet !== null) return refusalText(i18n.t, unmet);
  if (code === 'forbidden') {
    const reason = KNOWN_REASONS.find((known) => known === detailOf(details, 'reason'));
    if (reason) return i18n.t(`apiError.reason.${reason}`);
    if (detailOf(details, 'permission') !== null) return i18n.t('apiError.missingPermission');
  }
  const key = `apiError.code.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('apiError.code.internal');
}
