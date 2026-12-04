// Generate local trial configuration without printing secrets or overwriting an existing .env.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
export async function initTrial(directory: string) {
  const password = randomBytes(24).toString('hex');
  await writeFile(
    resolve(directory, '.env'),
    [
      `POSTGRES_PASSWORD=${password}`,
      `DATABASE_URL=postgresql://rr:${password}@postgres:5432/rr`,
      `MIGRATOR_DATABASE_URL=postgresql://rr:${password}@postgres:5432/rr`,
      `SESSION_SECRET=${randomBytes(32).toString('hex')}`,
      `RR_SECRETS_KEY=${randomBytes(32).toString('hex')}`,
      'PUBLIC_URL=http://localhost:8080',
      'WEB_PORT=8080',
      'WEB_BIND_ADDRESS=127.0.0.1',
      'RR_DOCKER_NODE_ENV=development',
      'RR_TRIAL_BOOTSTRAP=true',
      `RR_TRIAL_ADMIN_PASSWORD=${randomBytes(24).toString('hex')}`,
      '',
    ].join('\n'),
    { flag: 'wx', mode: 0o600 },
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await initTrial(process.cwd());
    console.log(
      'Created .env for a localhost-only trial. Production needs HTTPS and dedicated database roles.',
    );
  } catch (error) {
    console.error(
      (error as NodeJS.ErrnoException).code === 'EEXIST'
        ? 'Refusing to overwrite .env'
        : 'Could not initialize trial configuration',
    );
    process.exitCode = 1;
  }
}
