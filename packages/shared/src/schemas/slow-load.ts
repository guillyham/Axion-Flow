// What the browser felt as slow, sent by the web app on its own (apps/web/src/performance/) to
// `POST /api/v1/slow-loads`, which writes it to the server's lag log (apps/api/src/performance/).
// The server alone cannot see a slow connection, a request waiting its turn in the browser or a
// page that froze, and those feel the same to the person waiting.
// Nothing here may carry a query string, a body, a password or a token.
import { z } from 'zod';

/** A load that takes this long is reported. */
export const SLOW_LOAD_MS = 2000;
/** A page that cannot react for this long is reported. */
export const PAGE_FROZEN_MS = 1000;
/** How many slow moments one report holds; the browser sends the slowest ones. */
export const SLOW_LOADS_PER_REPORT = 20;
/** How many reports one person may send in a minute. */
export const SLOW_LOAD_REPORTS_PER_MINUTE = 10;

/** A day: longer than that is a computer that slept, and the report says no more than this. */
const MILLISECONDS_MAX = 24 * 60 * 60_000;
const milliseconds = z.number().int().min(0).max(MILLISECONDS_MAX);

const slowLoad = z.strictObject({
  /**
   * - `request`: something the page fetched (the API, the app's own files).
   * - `page`: the page itself, when it was opened or reloaded.
   * - `frozen`: the page could not react, busy with its own work.
   */
  kind: z.enum(['request', 'page', 'frozen']),
  /** What was loaded, without query; null for `frozen`. */
  path: z.string().min(1).max(1000).nullable(),
  /** How long before the report was sent it began. */
  startedMsAgo: milliseconds,
  ms: milliseconds,
  /** Where the time went; null for `frozen`. */
  phases: z
    .strictObject({
      /** Waiting for its turn in the browser, before anything was sent. */
      queued: milliseconds,
      /** Finding the server and opening a connection. */
      connecting: milliseconds,
      /** From the request sent to the first byte: the server, and the way there and back. */
      waiting: milliseconds,
      /** Receiving the answer. */
      downloading: milliseconds,
    })
    .nullable(),
  /** `h2`, `http/1.1`, `h3`; null when the browser does not say. */
  protocol: z.string().max(20).nullable(),
  /** Bytes received, as sent on the wire; 0 from the browser's cache. */
  bytes: z.number().int().min(0).nullable(),
});

export const slowLoadsBody = z.strictObject({
  /** The page the person was on, without query. */
  page: z.string().min(1).max(1000),
  appBuild: z.string().max(100).nullable(),
  /** The page was in a background tab, where browsers slow things down on purpose. */
  inBackground: z.boolean(),
  loads: z.array(slowLoad).min(1).max(SLOW_LOADS_PER_REPORT),
});
export type SlowLoadsBody = z.infer<typeof slowLoadsBody>;
export type SlowLoad = SlowLoadsBody['loads'][number];
