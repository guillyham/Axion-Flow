// How the web app sends what goes wrong to the error registry: what a report holds, and how it
// keeps a loop of errors from sending a flood (the server has its own limit too).
import { ApiError } from '../api.js';
import { createErrorReporter, reportOfApiFailure, type SentReport } from './reporter.js';

function setup() {
  const sent: SentReport[] = [];
  let now = 0;
  const reporter = createErrorReporter({
    send: async (report) => {
      sent.push(report);
    },
    now: () => now,
    location: () => ({ pathname: '/tasks/12', search: '?tab=log' }),
    userAgent: 'Mozilla/5.0 (test)',
    appBuild: 'test-build',
  });
  return { reporter, sent, advance: (ms: number) => (now += ms) };
}

test('a report holds the kind, message, stack, path without query, user agent and build', () => {
  const { reporter, sent } = setup();
  const error = new Error('Boom');
  reporter.report('browser_error', error);
  expect(sent).toEqual([
    {
      kind: 'browser_error',
      message: 'Boom',
      stack: error.stack,
      path: '/tasks/12',
      userAgent: 'Mozilla/5.0 (test)',
      appBuild: 'test-build',
      method: null,
      statusCode: null,
    },
  ]);
});

test('a thrown value that is not an Error is reported by its text', () => {
  const { reporter, sent } = setup();
  reporter.report('unhandled_rejection', 'just a string');
  expect(sent[0]).toMatchObject({ message: 'just a string', stack: null });
});

test('long messages and stacks are cut to the server’s caps', () => {
  const { reporter, sent } = setup();
  const error = new Error('x'.repeat(5000));
  error.stack = 'y'.repeat(50_000);
  reporter.report('browser_error', error);
  expect(sent[0]!.message).toHaveLength(1000);
  expect(sent[0]!.stack).toHaveLength(16_000);
});

test('the same error again within a few seconds is sent once', () => {
  const { reporter, sent, advance } = setup();
  reporter.report('browser_error', new Error('Boom'));
  reporter.report('browser_error', new Error('Boom'));
  advance(11_000);
  reporter.report('browser_error', new Error('Boom'));
  expect(sent).toHaveLength(2);
});

test('at most ten reports a minute leave the browser', () => {
  const { reporter, sent, advance } = setup();
  for (let index = 0; index < 15; index++) reporter.report('browser_error', new Error(`E${index}`));
  expect(sent).toHaveLength(10);
  advance(60_000);
  reporter.report('browser_error', new Error('later'));
  expect(sent).toHaveLength(11);
});

test('a failing send is swallowed: reporting never throws nor reports itself', async () => {
  const reporter = createErrorReporter({
    send: async () => {
      throw new Error('offline');
    },
    now: () => 0,
    location: () => ({ pathname: '/', search: '' }),
    userAgent: null,
    appBuild: null,
  });
  expect(() => reporter.report('browser_error', new Error('Boom'))).not.toThrow();
});

describe('reportOfApiFailure', () => {
  test('a 5xx from the API is a failure to report, with its call', () => {
    const error = new ApiError(502, 'internal', 'HTTP 502', undefined, {
      method: 'GET',
      path: '/tasks/12',
    });
    expect(reportOfApiFailure(error)).toEqual({ method: 'GET', statusCode: 502 });
  });

  test('a call that got no answer is reported without a status', () => {
    const error = new ApiError(0, 'network', 'Failed to fetch', undefined, {
      method: 'POST',
      path: '/tasks',
    });
    expect(reportOfApiFailure(error)).toEqual({ method: 'POST', statusCode: null });
  });

  test('a 4xx is an answer, not a failure, and anything else is not an API error', () => {
    expect(reportOfApiFailure(new ApiError(404, 'not_found', 'Not found'))).toBeNull();
    expect(reportOfApiFailure(new Error('Boom'))).toBeNull();
  });
});
