// Where the web app catches errors for the registry (reporter.ts), with no action from the person:
// - uncaught errors (`window` `error`) and promises nobody caught (`unhandledrejection`);
// - API calls of the query layer that came back 5xx or got no answer (`reportQueryFailure`, given
//   to TanStack Query's caches in main.tsx);
// - screens that failed to draw: ErrorScreen.tsx reports those itself.
import { ApiError } from '../api.js';
import { apiFailureMessage, reportOfApiFailure, type ErrorReporter } from './reporter.js';

/** Reports what goes wrong outside React: call once, when the app starts. */
export function installErrorCapture(reporter: ErrorReporter, target: Window = window): void {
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
 * Given to TanStack Query's `QueryCache` and `MutationCache` as `onError` (main.tsx).
 */
export function reportApiFailure(reporter: ErrorReporter, error: unknown): boolean {
  const call = reportOfApiFailure(error);
  if (call === null) return false;
  const apiError = error as ApiError;
  // Grouped by the call and its outcome; the stack is still where the call was made.
  const failure = new Error(apiFailureMessage(apiError));
  failure.stack = apiError.stack;
  reporter.report('api_failure', failure, call);
  return true;
}
