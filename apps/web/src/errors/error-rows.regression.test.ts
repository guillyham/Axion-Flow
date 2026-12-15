// @vitest-environment happy-dom
// Regression (owner's error report, 2026-12-15): 38 open errors were a handful of moments. Each time
// a person's connection dropped, every call under way became a row of its own, up to ten; and an
// error marked as resolved came back as a new row after each deploy, since rows were told apart by
// positions and file names in the built code, which every build changes.
import { topStackFrame } from '@rr/shared';
import { beforeEach, expect, test } from 'vitest';
import { ApiError } from '../api.js';
import { installErrorCapture, reportApiFailure } from './capture.js';
import { createErrorReporter, type SentReport } from './reporter.js';

let sent: SentReport[];
let now: number;
let pathname: string;

function reporter() {
  return createErrorReporter({
    send: async (report) => void sent.push(report),
    now: () => now,
    location: () => ({ pathname, search: '' }),
    userAgent: null,
    appBuild: null,
  });
}

beforeEach(() => {
  sent = [];
  now = 1_000_000;
  pathname = '/eu';
});

const noAnswer = (path: string, method = 'GET') =>
  new ApiError(0, 'network', 'Sem conexão', undefined, { method, path });
const serverError = (path: string) =>
  new ApiError(503, 'internal', 'HTTP 503', undefined, { method: 'GET', path });

/** What tells two rows of Erros apart besides the kind and the screen (error-fingerprint.ts). */
const rowOf = (report: SentReport) => [report.message, topStackFrame(report.stack)];

test('a lost connection is one report, however many calls it took down', () => {
  const errors = reporter();

  for (const path of ['/clients', '/tasks/7/time', '/tasks/7/log', '/boards']) {
    reportApiFailure(errors, noAnswer(path));
  }

  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: 'api_failure', method: 'GET', statusCode: null });
  expect(sent[0]!.stack).toContain('GET /clients');
});

test('connections lost at other times, on other calls, are the same row', () => {
  const errors = reporter();

  reportApiFailure(errors, noAnswer('/clients'));
  now += 5 * 60_000;
  reportApiFailure(errors, noAnswer('/tasks/7', 'PATCH'));

  expect(sent).toHaveLength(2);
  expect(rowOf(sent[0]!)).toEqual(rowOf(sent[1]!));
});

test('a call the server failed is told apart by the call, not by where the built code made it', () => {
  const errors = reporter();
  const before = serverError('/ask');
  before.stack = 'ApiError: x\n    at uo (https://flow.test/assets/index-CKqW0Tmu.js:3:282859)';
  const afterADeploy = serverError('/ask');
  afterADeploy.stack =
    'ApiError: x\n    at WM (https://flow.test/assets/index-DAWaIV-U.js:67:354775)';

  reportApiFailure(errors, before);
  now += 5 * 60_000;
  reportApiFailure(errors, afterADeploy);
  now += 5 * 60_000;
  reportApiFailure(errors, serverError('/boards'));

  expect(rowOf(sent[0]!)).toEqual(rowOf(sent[1]!));
  expect(rowOf(sent[0]!)).not.toEqual(rowOf(sent[2]!));
});

test('a file of the app that did not load is the same error in every build', () => {
  const errors = reporter();
  const missing = (file: string) =>
    new TypeError(`Failed to fetch dynamically imported module: https://flow.test/assets/${file}`);

  errors.report('render_error', missing('ClientsScreen-dN4QuIE9.js'));
  now += 5 * 60_000;
  errors.report('render_error', missing('ClientsScreen-yLY_0D-k.js'));

  expect(sent[0]!.message).toBe(
    'Failed to fetch dynamically imported module: https://flow.test/assets/ClientsScreen.js',
  );
  expect(sent[1]!.message).toBe(sent[0]!.message);
});

test('calls cut short because the person is leaving the page are not errors', () => {
  const errors = reporter();
  installErrorCapture(errors, window);

  window.dispatchEvent(new Event('beforeunload'));
  reportApiFailure(errors, noAnswer('/clients'));
  reportApiFailure(errors, serverError('/ask'));

  expect(sent.map((report) => report.statusCode)).toEqual([503]);
});
