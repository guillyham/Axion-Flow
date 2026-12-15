// Regression (owner's error report, 2026-12-15): after a deploy, a tab opened before it asked for a
// screen's file the new build no longer has. The router's own lazyRouteComponent reloads the page but
// shows the error screen first, and reports it; lazyPart (components/lazyPart.test.tsx) keeps the
// placeholder up until the page has reloaded.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

test('every screen loads through lazyPart, never the router’s lazyRouteComponent', () => {
  const router = readFileSync(fileURLToPath(new URL('./router.tsx', import.meta.url)), 'utf8');

  expect(router).not.toMatch(/lazyRouteComponent\(/);
  expect(router.match(/lazyPart\(/g)?.length).toBeGreaterThan(15);
});
