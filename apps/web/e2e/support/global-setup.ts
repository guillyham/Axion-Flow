// Starts what the e2e tests run against and returns the teardown that stops it all:
// 1. support/api-server.ts in a child process (throwaway PostgreSQL + the API + seed data);
// 2. the Vite dev server in this process, proxying `/api` to that API; and a second one on the next
//    port for the API's single-company installation (custom-reports.spec.ts).
// The seed is handed to the tests through RR_E2E_SEED (workers inherit this process's env).
//
// Temporary files: first the stale folders of crashed or killed runs are swept (temp-dirs.ts;
// never those of a run still going). Then one temporary folder of this run holds everything the
// API server writes (its PostgreSQL and the uploaded files); teardown, or a failed start, removes it.
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeTempDir, sweepStaleTempDirs } from '@rr/db/temp-dirs';
import { createServer, type ViteDevServer } from 'vite';
import type { E2eSeed } from './api-server.js';

// RR_E2E_WEB_PORT lets two checkouts run their e2e suites at the same time.
export const E2E_WEB_PORT = Number(process.env.RR_E2E_WEB_PORT || 5174);
// The single-company installation's web address (api-server.ts, `singleCompany`): the next port.
const SINGLE_COMPANY_WEB_PORT = E2E_WEB_PORT + 1;
const webDir = fileURLToPath(new URL('../../', import.meta.url));
const serverScript = fileURLToPath(new URL('./api-server.ts', import.meta.url));
// How long the API (PostgreSQL, migrations, seed) may take to start. RR_E2E_API_START_SECONDS raises it
// on a machine busy with other test servers, where 240 s was seen to be just too short.
const API_START_SECONDS = Number(process.env.RR_E2E_API_START_SECONDS || 240);

/** Last resort: the whole tree, PostgreSQL included. */
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    child.kill('SIGKILL');
  }
}

function startApi(tempDir: string): Promise<{ child: ChildProcess; seed: E2eSeed }> {
  const child = spawn(process.execPath, ['--import', 'tsx', serverScript], {
    cwd: webDir,
    env: {
      ...process.env,
      RR_E2E_WEB_ORIGIN: `http://localhost:${E2E_WEB_PORT}`,
      RR_E2E_SINGLE_COMPANY_WEB_ORIGIN: `http://localhost:${SINGLE_COMPANY_WEB_PORT}`,
      RR_E2E_TEMP_DIR: tempDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stderr!.pipe(process.stderr);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => {
      killTree(child);
      reject(new Error(`e2e API did not start in ${API_START_SECONDS} s`));
    }, API_START_SECONDS * 1000);
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      out += chunk;
      const line = out.split('\n').find((l) => l.startsWith('RR_E2E_READY '));
      if (line) {
        clearTimeout(timer);
        resolve({ child, seed: JSON.parse(line.slice('RR_E2E_READY '.length)) as E2eSeed });
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`e2e API exited early with code ${code}`));
    });
  });
}

function stopApi(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const kill = setTimeout(() => killTree(child), 60_000);
    child.once('exit', () => {
      clearTimeout(kill);
      resolve();
    });
    child.stdin!.write('stop\n');
  });
}

/** Removes this run's folder; one still held is left for the next run's sweep. */
async function removeRunFolder(tempDir: string): Promise<void> {
  try {
    await removeTempDir(tempDir);
  } catch (error) {
    console.warn(`e2e: could not remove ${tempDir}; the next run removes it.`, error);
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  await sweepStaleTempDirs();
  const tempDir = await makeTempDir('e2e');

  let api;
  try {
    api = await startApi(tempDir);
  } catch (error) {
    await removeRunFolder(tempDir);
    throw error;
  }
  process.env.RR_E2E_SEED = JSON.stringify(api.seed);
  process.env.RR_API_URL = api.seed.apiUrl;

  const webServers: ViteDevServer[] = [];
  const stopAll = async () => {
    for (const server of webServers) await server.close();
    await stopApi(api.child);
    await removeRunFolder(tempDir);
  };
  try {
    webServers.push(await startWeb(E2E_WEB_PORT, api.seed.apiUrl, 'vite'));
    webServers.push(
      await startWeb(SINGLE_COMPANY_WEB_PORT, api.seed.singleCompany.apiUrl, 'vite-e2e-single'),
    );
  } catch (error) {
    await stopAll();
    throw error;
  }
  return stopAll;
}

/**
 * A Vite dev server on `port` forwarding `/api` to `apiUrl`. Each has a cache folder of its own
 * under node_modules (`cacheName`), so two servers never write the same pre-bundled files.
 */
async function startWeb(port: number, apiUrl: string, cacheName: string): Promise<ViteDevServer> {
  const server = await createServer({
    root: webDir,
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    cacheDir: fileURLToPath(new URL(`../../node_modules/.${cacheName}`, import.meta.url)),
    server: { port, strictPort: true, proxy: { '/api': { target: apiUrl, ws: true } } },
    logLevel: 'warn',
  });
  await server.listen();
  return server;
}
