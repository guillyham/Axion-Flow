// The production compose file must hand RR_SECRETS_KEY to the API and the worker. Regression: its
// shared environment left the key out, so a Docker install could not save the SMTP password or a
// profile's API credentials (README, "Self-host on a server").
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const compose = readFileSync(new URL('../../../docker-compose.yml', import.meta.url), 'utf8');

/** The `x-env` block every service merges in: the lines up to the next top-level key. */
function sharedEnvironment(): string {
  const start = compose.indexOf('x-env: &env');
  expect(start, 'x-env block').toBeGreaterThanOrEqual(0);
  const end = compose.indexOf('\nservices:', start);
  return compose.slice(start, end);
}

test('the shared environment requires RR_SECRETS_KEY, so compose refuses to start without it', () => {
  expect(sharedEnvironment()).toMatch(/^\s+RR_SECRETS_KEY: \$\{RR_SECRETS_KEY:\?.+\}$/m);
});

test('optional PostgreSQL keeps the external path and a pgvector-enabled trial', () => {
  expect(compose).toContain('profiles: [with-postgres, with-mysql]');
  expect(compose).toContain('image: pgvector/pgvector:pg17');
  expect(compose).toContain('POSTGRES_DB: rr');
  expect(compose).toContain('rr-postgres:/var/lib/postgresql/data');
  expect(compose).toContain('pg_isready');
  expect(compose).toContain('MIGRATOR_DATABASE_URL');
  expect(compose).not.toContain('image: mysql');
  expect(compose).not.toContain('ports: [5432');
});

test('trial administrator credentials are restricted to the one-shot migrator', () => {
  expect(sharedEnvironment()).not.toContain('RR_TRIAL_ADMIN_PASSWORD');
  const migrator = compose.slice(compose.indexOf('\n  migrate:'), compose.indexOf('\n  api:'));
  expect(migrator).toContain('src/migrate-deployment.ts');
  expect(migrator).toContain('RR_TRIAL_BOOTSTRAP: ${RR_TRIAL_BOOTSTRAP:-false}');
  expect(migrator).toContain('RR_TRIAL_ADMIN_PASSWORD: ${RR_TRIAL_ADMIN_PASSWORD:-}');
  expect(compose.slice(compose.indexOf('\n  api:'))).not.toContain('RR_TRIAL_ADMIN_PASSWORD');
});

test('the API image includes the read-only spreadsheet role grant script', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  expect(dockerfile).toContain('packages/db/sql packages/db/sql');
});
