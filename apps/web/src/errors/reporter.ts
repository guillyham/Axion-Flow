// Sends what goes wrong in the browser to the error registry (`POST /api/v1/error-reports`,
// packages/shared/src/schemas/error-report.ts), by itself, with no action from the person.
//
// A loop of errors must not become a flood: the same error again within `REPEAT_MS` is sent once,
// and at most `MAX_PER_MINUTE` reports leave the browser in a minute (the server also limits each
// person). Sending uses `fetch` directly, never `api.ts`, and swallows its own failure, so a
// failing report can never report itself.
import {
  ERROR_APP_BUILD_MAX,
  ERROR_MESSAGE_MAX,
  ERROR_STACK_MAX,
  ERROR_USER_AGENT_MAX,
  routePattern,
  type BrowserErrorKind,
  type ErrorReportBody,
} from '@rr/shared';
import { ApiError } from '../api.js';

/** What leaves the browser: every field set, cut to the server's caps. */
export type SentReport = Required<ErrorReportBody>;

const REPEAT_MS = 10_000;
/** The calls a lost connection takes down within this long are one outage, reported once. */
const OUTAGE_MS = 60_000;
const MAX_PER_MINUTE = 10;

export type ReporterOptions = {
  send: (report: SentReport) => Promise<void>;
  now: () => number;
  location: () => { pathname: string; search: string };
  userAgent: string | null;
  appBuild: string | null;
};

export type ErrorReporter = {
  /** Reports `thrown` as `kind`. `call`: the API call, for `api_failure`. Never throws. */
  report(
    kind: BrowserErrorKind,
    thrown: unknown,
    call?: { method: string | null; statusCode: number | null },
  ): void;
  /** Reports that the server gave no answer, once per outage. `firstCall`: what was being asked. */
  reportLostConnection(firstCall: string, call: { method: string | null; statusCode: null }): void;
};

/** The hash a build puts in its files' names, `ClientsScreen-yLYG0DRk.js`: new with every build. */
const BUILD_HASH = /-[\w-]{8}(?=\.(?:js|css)\b)/g;

function cut(text: string, max: number): string {
  const characters = [...text];
  return characters.length <= max ? text : characters.slice(0, max).join('');
}

function messageOf(thrown: unknown): string {
  // An API refusal is reported in the server's own words, the same for every reader's language.
  if (
    thrown instanceof Error &&
    'serverMessage' in thrown &&
    typeof thrown.serverMessage === 'string'
  ) {
    return thrown.serverMessage;
  }
  if (thrown instanceof Error) return thrown.message || thrown.name;
  return String(thrown);
}

function stackOf(thrown: unknown): string | null {
  if (thrown instanceof Error && thrown.stack) return cut(thrown.stack, ERROR_STACK_MAX);
  return null;
}

export function createErrorReporter(options: ReporterOptions): ErrorReporter {
  let outageReportedAt = Number.NEGATIVE_INFINITY;
  const lastSentAt = new Map<string, number>();
  let minute = -1;
  let sentThisMinute = 0;

  /** Whether this report may leave now, counting it if so. */
  function mayGo(key: string): boolean {
    const now = options.now();
    const previous = lastSentAt.get(key);
    if (previous !== undefined && now - previous < REPEAT_MS) return false;
    const currentMinute = Math.floor(now / 60_000);
    if (currentMinute !== minute) {
      minute = currentMinute;
      sentThisMinute = 0;
      lastSentAt.clear();
    }
    if (sentThisMinute >= MAX_PER_MINUTE) return false;
    sentThisMinute += 1;
    lastSentAt.set(key, now);
    return true;
  }

  const reporter: ErrorReporter = {
    reportLostConnection(firstCall, call) {
      const now = options.now();
      if (now - outageReportedAt < OUTAGE_MS) return;
      outageReportedAt = now;
      const lost = new Error('No answer from the server: the connection was lost');
      lost.stack = `First call without an answer: ${firstCall}`;
      reporter.report('api_failure', lost, call);
    },
    report(kind, thrown, call) {
      const text = messageOf(thrown).replace(BUILD_HASH, '');
      const message = cut(text, ERROR_MESSAGE_MAX).trim() || kind;
      const path = options.location().pathname;
      if (!mayGo(`${kind}\n${message}\n${path}`)) return;
      const report: SentReport = {
        kind,
        message,
        stack: stackOf(thrown),
        path,
        userAgent: options.userAgent === null ? null : cut(options.userAgent, ERROR_USER_AGENT_MAX),
        appBuild: options.appBuild === null ? null : cut(options.appBuild, ERROR_APP_BUILD_MAX),
        method: call?.method ?? null,
        statusCode: call?.statusCode ?? null,
      };
      options.send(report).catch(() => undefined);
    },
  };
  return reporter;
}

/** The failed call's method, and its status: null when no answer came. */
export type ApiFailureCall =
  { method: string | null; statusCode: number } | { method: string | null; statusCode: null };

/**
 * The call to report when `error` is an API call that failed on the server's side (5xx) or got no
 * answer; null for anything else. A 4xx is an answer (not found, not allowed), not a failure.
 */
export function reportOfApiFailure(error: unknown): ApiFailureCall | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'network') return { method: error.call?.method ?? null, statusCode: null };
  // A backup is being restored: the app is closed on purpose.
  if (error.code === 'restoring') return null;
  if (error.status >= 500) return { method: error.call?.method ?? null, statusCode: error.status };
  return null;
}

/** The call by its route, `GET /tasks/:number`. */
export function describeCall(error: ApiError): string {
  return error.call ? `${error.call.method} ${routePattern(error.call.path)}` : 'API call';
}

/** The message an API failure is grouped by: the call's route and what came back. */
export function apiFailureMessage(error: ApiError): string {
  return `${describeCall(error)} failed: HTTP ${error.status}`;
}

async function sendWithFetch(report: SentReport): Promise<void> {
  await fetch('/api/v1/error-reports', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(report),
    // The page may be going away (an error while leaving it).
    keepalive: true,
  });
}

/** The web app's build, from `RR_BUILD` when it was built (vite.config.ts); `dev` otherwise. */
export const APP_BUILD: string = typeof __RR_BUILD__ === 'string' ? __RR_BUILD__ : 'dev';

/** The reporter the app uses. */
export const errorReporter: ErrorReporter = createErrorReporter({
  send: sendWithFetch,
  now: () => Date.now(),
  location: () => window.location,
  userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
  appBuild: APP_BUILD,
});
