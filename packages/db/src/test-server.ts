// One real PostgreSQL 17 cluster per test run; individual test databases clone a migrated template.
import { startLocalPostgres } from './postgres-server.js';
import { sweepStaleTempDirs } from './temp-dirs.js';
export { startLocalPostgres } from './postgres-server.js';
export default async function setup(): Promise<() => Promise<void>> {
  await sweepStaleTempDirs();
  if (process.env.RR_TEST_POSTGRES_URL) return async () => {};
  const server = await startLocalPostgres();
  process.env.RR_TEST_POSTGRES_URL = server.url;
  try {
    const { prepareTestTemplate } = await import('./testing.js');
    await prepareTestTemplate(server.url);
  } catch (error) {
    await server.stop();
    throw error;
  }
  return async () => {
    delete process.env.RR_TEST_POSTGRES_URL;
    await server.stop();
  };
}
