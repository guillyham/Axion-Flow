// The error registry: every error people run into, recorded by itself so the team can improve the
// system as it is used. The API records its own unhandled errors (5xx); the web app sends what
// goes wrong in the browser to `POST /api/v1/error-reports`. Identical errors are grouped by a
// fingerprint into one `error_groups` row; each time it happens is an `error_occurrences` row.
// Nothing here may carry a request body, a password, a token or a cookie.
import { z } from 'zod';
import { multilineTextInput, textInput } from '../text.js';
import { isoDateTime } from './common.js';

/**
 * What kind of error it was. The kind is part of the fingerprint, so the same message thrown on
 * the server and seen in the browser are two groups.
 * - `server_error`: an unhandled error in the API, answered with a 5xx.
 * - `browser_error`: an uncaught error in the page (`window.onerror`).
 * - `unhandled_rejection`: a promise rejected with nobody to catch it.
 * - `render_error`: a screen that failed to draw (the error boundary caught it).
 * - `api_failure`: an API call the web app made that came back 5xx or never got an answer.
 * - `manual_report`: "Reportar problema" with no recent error to attach the sentence to.
 */
export const errorKinds = [
  'server_error',
  'browser_error',
  'unhandled_rejection',
  'render_error',
  'api_failure',
  'manual_report',
] as const;
export type ErrorKind = (typeof errorKinds)[number];

/** The kinds the browser may send; `server_error` is recorded by the API alone. */
export const browserErrorKinds = [
  'browser_error',
  'unhandled_rejection',
  'render_error',
  'api_failure',
] as const;
export type BrowserErrorKind = (typeof browserErrorKinds)[number];

/** Where an admin put the group: still to look at, fixed, or not worth fixing. */
export const errorGroupStatuses = ['open', 'resolved', 'ignored'] as const;
export type ErrorGroupStatus = (typeof errorGroupStatuses)[number];

// Size caps: a report is small, so a loop of errors cannot fill the database.
export const ERROR_MESSAGE_MAX = 1000;
export const ERROR_STACK_MAX = 16_000;
export const ERROR_PATH_MAX = 1000;
export const ERROR_USER_AGENT_MAX = 500;
export const ERROR_APP_BUILD_MAX = 100;
export const ERROR_NOTE_MAX = 1000;
/** The largest body `POST /error-reports` accepts, in bytes. */
export const ERROR_REPORT_BODY_MAX_BYTES = 32 * 1024;
/** How many occurrences each group keeps; older ones are removed as new ones arrive. */
export const ERROR_OCCURRENCES_KEPT = 50;
/** How many reports one person may send in a minute. */
export const ERROR_REPORTS_PER_MINUTE = 30;

/** What the web app sends when something goes wrong in the browser. */
export const errorReportBody = z.strictObject({
  kind: z.enum(browserErrorKinds),
  message: textInput({ max: ERROR_MESSAGE_MAX }),
  stack: z.string().max(ERROR_STACK_MAX).nullable().default(null),
  /** The page's path, without query or hash: `/tasks/123`. */
  path: z.string().min(1).max(ERROR_PATH_MAX),
  userAgent: z.string().max(ERROR_USER_AGENT_MAX).nullable().default(null),
  appBuild: z.string().max(ERROR_APP_BUILD_MAX).nullable().default(null),
  /** For `api_failure`: the call that failed. */
  method: z.string().max(10).nullable().default(null),
  /** For `api_failure`: its status, or null when no answer came (a network failure). */
  statusCode: z.number().int().min(100).max(599).nullable().default(null),
});
export type ErrorReportBody = z.input<typeof errorReportBody>;

/** "Reportar problema": a sentence about what the person was doing. */
export const problemReportBody = z.strictObject({
  note: multilineTextInput({ max: ERROR_NOTE_MAX }),
  path: z.string().min(1).max(ERROR_PATH_MAX),
  userAgent: z.string().max(ERROR_USER_AGENT_MAX).nullable().default(null),
  appBuild: z.string().max(ERROR_APP_BUILD_MAX).nullable().default(null),
});
export type ProblemReportBody = z.input<typeof problemReportBody>;

export const problemReportResponse = z.object({
  /** True when the sentence went onto the person's latest error; false when it stands alone. */
  attachedToError: z.boolean(),
  groupId: z.string(),
});
export type ProblemReportResponse = z.infer<typeof problemReportResponse>;

export const errorGroupListQuery = z.object({
  sort: z.enum(['recent', 'frequent']).default('recent'),
  status: z.enum(errorGroupStatuses).optional(),
});

export const updateErrorGroupBody = z.strictObject({ status: z.enum(errorGroupStatuses) });
export type UpdateErrorGroupBody = z.infer<typeof updateErrorGroupBody>;

export const errorGroupResponse = z.object({
  id: z.string(),
  kind: z.enum(errorKinds),
  message: z.string(),
  route: z.string(),
  topFrame: z.string().nullable(),
  status: z.enum(errorGroupStatuses),
  firstSeenAt: isoDateTime,
  lastSeenAt: isoDateTime,
  occurrenceCount: z.number().int(),
  userCount: z.number().int(),
});
export type ErrorGroupResponse = z.infer<typeof errorGroupResponse>;

export const errorGroupListResponse = z.object({ items: z.array(errorGroupResponse) });
export type ErrorGroupListResponse = z.infer<typeof errorGroupListResponse>;

export const errorOccurrenceResponse = z.object({
  id: z.string(),
  occurredAt: isoDateTime,
  userId: z.string().nullable(),
  userName: z.string().nullable(),
  message: z.string(),
  stack: z.string().nullable(),
  path: z.string(),
  method: z.string().nullable(),
  statusCode: z.number().int().nullable(),
  requestId: z.string().nullable(),
  userAgent: z.string().nullable(),
  appBuild: z.string().nullable(),
  note: z.string().nullable(),
});
export type ErrorOccurrenceResponse = z.infer<typeof errorOccurrenceResponse>;

export const errorGroupDetailResponse = errorGroupResponse.extend({
  /** Newest first; at most `ERROR_OCCURRENCES_KEPT`. */
  occurrences: z.array(errorOccurrenceResponse),
});
export type ErrorGroupDetailResponse = z.infer<typeof errorGroupDetailResponse>;

/**
 * Configurações › Erros › Exportar: the groups the screen's filters show, each with every
 * occurrence it keeps, so a developer can fix them from one file. Asked with `errorGroupListQuery`.
 */
export const errorExportResponse = z.object({
  exportedAt: isoDateTime,
  /** The filters the list had: `status` null is "Todos". */
  filters: z.object({
    sort: z.enum(['recent', 'frequent']),
    status: z.enum(errorGroupStatuses).nullable(),
  }),
  items: z.array(errorGroupDetailResponse),
});
export type ErrorExportResponse = z.infer<typeof errorExportResponse>;
