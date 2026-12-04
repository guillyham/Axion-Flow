// The pieces that decide which errors count as "the same error" in the error registry.
import { fingerprintSource, routePattern, topStackFrame } from './error-fingerprint.js';

describe('topStackFrame', () => {
  test('takes the first frame of a V8 (Chrome, Node) stack', () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'name')",
      '    at TaskTitle (http://localhost:5173/src/task/TaskTitle.tsx?t=1732886400000:12:34)',
      '    at renderWithHooks (http://localhost:5173/node_modules/react-dom.js:100:1)',
    ].join('\n');
    expect(topStackFrame(stack)).toBe(
      'TaskTitle (http://localhost:5173/src/task/TaskTitle.tsx:12:34)',
    );
  });

  test('takes the first frame of a Firefox or Safari stack', () => {
    const stack =
      'TaskTitle@http://localhost:5173/assets/index-abc.js:3:99\nrender@http://x/y.js:1:1';
    expect(topStackFrame(stack)).toBe('TaskTitle@http://localhost:5173/assets/index-abc.js:3:99');
  });

  test('is null when there is no stack or no frame in it', () => {
    expect(topStackFrame(null)).toBeNull();
    expect(topStackFrame('Error: only a message')).toBeNull();
  });
});

describe('routePattern', () => {
  test('replaces task numbers and ids with placeholders, so every task is one route', () => {
    expect(routePattern('/tasks/123')).toBe('/tasks/:number');
    expect(routePattern('/boards/01JDZ8F6X3V9Q2K7M4N5P6R7S8')).toBe('/boards/:id');
  });

  test('drops the query and the hash', () => {
    expect(routePattern('/eu?tab=time#top')).toBe('/eu');
  });

  test('leaves named segments alone', () => {
    expect(routePattern('/api/v1/tasks/:number')).toBe('/api/v1/tasks/:number');
    expect(routePattern('/')).toBe('/');
  });
});

describe('fingerprintSource', () => {
  test('is the same for the same kind, message, top frame and route', () => {
    const one = { kind: 'browser_error', message: 'Boom', topFrame: 'a.js:1:1', route: '/eu' };
    expect(fingerprintSource(one)).toBe(fingerprintSource({ ...one }));
  });

  test('differs when any of the four differs', () => {
    const one = { kind: 'browser_error', message: 'Boom', topFrame: 'a.js:1:1', route: '/eu' };
    const source = fingerprintSource(one);
    expect(fingerprintSource({ ...one, kind: 'render_error' })).not.toBe(source);
    expect(fingerprintSource({ ...one, message: 'Bang' })).not.toBe(source);
    expect(fingerprintSource({ ...one, topFrame: null })).not.toBe(source);
    expect(fingerprintSource({ ...one, route: '/tasks/:number' })).not.toBe(source);
  });
});
