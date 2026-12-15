// Where the web app catches errors for the registry (reporter.ts), with no action from the person:
// - uncaught errors (`window` `error`) and promises nobody caught (`unhandledrejection`);
// - API calls of the query layer that came back 5xx or got no answer (`reportQueryFailure`, given
//   to TanStack Query's caches in main.tsx);
// - screens that failed to draw: ErrorScreen.tsx reports those itself.
//
// The registry shows one row per error (packages/shared/src/error-fingerprint.ts), so an API failure
// is told apart by its call and outcome alone, never by where the built code made the call: every
// build changes that, and an error marked as resolved came back as a new row after each deploy. A
// call with no answer says nothing about the call, only that the connection was lost, so a whole
// outage is one report (owner's error report, 2026-12-15: 38 rows were a handful of moments).
import { ApiError } from '../api.js';
import {
  apiFailureMessage,
  describeCall,
  reportOfApiFailure,
  type ErrorReporter,
} from './reporter.js';

/** Leaving the page cuts its calls short for this long at most: the leaving may be cancelled. */
const LEAVING_MS = 5_000;
let leavingSince = Number.NEGATIVE_INFINITY;
const isLeavingPage = () => performance.now() - leavingSince < LEAVING_MS;

/** Reports what goes wrong outside React: call once, when the app starts. */
export function installErrorCapture(reporter: ErrorReporter, target: Window = window): void {
  target.addEventListener('beforeunload', () => {
    leavingSince = performance.now();
  });
  target.addEventListener('error', (event) => {
    // A picture or script that failed to load fires `error` too, but not as an ErrorEvent.
    if (!(event instanceof ErrorEvent)) return;
    reporter.report('browser_error', event.error ?? event.message);
  });
  target.addEventListener('unhandledrejection', (event) => {
    // A failed API call nobody caught is the API failure it is (sent once: reporter.ts dedupes).
    if (reportApiFailure(reporter, event.reason)) return;
    reporter.report('unhandled_rejection', event.reason);
  });
}

/**
 * Reports `error` when it is an API call that failed (5xx or no answer); answers whether it was.
 * A call cut short because the person is leaving the page is one too, but not worth reporting.
 * Given to TanStack Query's `QueryCache` and `MutationCache` as `onError` (main.tsx).
 */
export function reportApiFailure(reporter: ErrorReporter, error: unknown): boolean {
  const call = reportOfApiFailure(error);
  if (call === null) return false;
  const apiError = error as ApiError;
  if (call.statusCode === null) {
    if (!isLeavingPage()) reporter.reportLostConnection(describeCall(apiError), call);
    return true;
  }
  const failure = new Error(apiFailureMessage(apiError));
  // Kept out: it only says where the built code makes its calls (see the module comment).
  delete failure.stack;
  reporter.report('api_failure', failure, call);
  return true;
}
