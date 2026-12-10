import { defineConfig } from '@playwright/test';

// `pnpm --filter @rr/web e2e`. globalSetup starts a throwaway PostgreSQL, the API and Vite on 5174
// (or RR_E2E_WEB_PORT, so two checkouts can run their suites at once), and a single-company
// installation on the next port; nothing here talks to a real server, and the browser reaches
// no host outside this machine (ONLY_LOCAL_HOSTS).
//
// Browser: RR_E2E_BROWSER_CHANNEL picks an installed one ('msedge', 'chrome'). On Windows it
// defaults to Edge, which every machine has, so no Playwright browser download is needed; elsewhere
// it is Playwright's own Chromium (`pnpm --filter @rr/web exec playwright install chromium`).
const webPort = Number(process.env.RR_E2E_WEB_PORT || 5174);
const channel =
  process.env.RR_E2E_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);

// The browser finds no host but localhost (IP addresses need no lookup): a request outside fails
// at once instead of waiting on the network. Every page links the fonts stylesheet from
// fonts.googleapis.com (index.html), and a page's `load` waits for it, so a slow fonts host timed
// specs out (outside-hosts.regression.spec.ts). Pages then use the fallback system font.
const ONLY_LOCAL_HOSTS = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/support/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    // Never a browser window, whatever the defaults become.
    headless: true,
    baseURL: `http://localhost:${webPort}`,
    locale: 'pt-BR',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: { args: [ONLY_LOCAL_HOSTS] },
    ...(channel ? { channel } : {}),
  },
});
