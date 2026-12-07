// The production compose file and Dockerfiles, read as text: there is no Docker on the machines
// that run the tests.
// - Regression: the shared environment once left RR_SECRETS_KEY out, so a Docker install could not
//   save the SMTP password or a profile's API credentials (README, "Self-host on a server").
// - Hardening for a small VM that also runs PostgreSQL: loopback-only web port, resource limits,
//   read-only containers without capabilities, rotated logs, images pinned by digest, production
//   dependencies only, and each container gets only the secrets it uses.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const root = new URL('../../../', import.meta.url);
// Normalized to LF: a Windows checkout has CRLF line endings.
const compose = readFileSync(new URL('docker-compose.yml', root), 'utf8').replace(/\r\n/g, '\n');
/** The file without comments, so a commented-out key never counts. */
const composeKeys = compose.replace(/^[ \t]*#.*\n/gm, '');

/** A service's block: from `  <name>:` to the next service or top-level key. */
function service(name: string): string {
  const start = composeKeys.indexOf(`\n  ${name}:\n`);
  expect(start, `service ${name}`).toBeGreaterThanOrEqual(0);
  const rest = composeKeys.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z-]+:\n|\n[a-z]/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** The block of an `x-…` extension (or any top-level key): up to the next top-level key. */
function topLevel(key: string): string {
  const start = composeKeys.indexOf(`\n${key}`);
  expect(start, key).toBeGreaterThanOrEqual(0);
  const rest = composeKeys.slice(start + 1);
  const end = rest.slice(1).search(/\n[a-z]/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** The lines of an `x-<name>: &<anchor>` extension. */
function anchorBlock(anchor: string): string {
  const found = new RegExp(`^x-[\\w-]+: &${anchor}\\n((?: {2}.*\\n|\\n)*)`, 'm').exec(composeKeys);
  expect(found, `anchor ${anchor}`).not.toBeNull();
  return found![1]!;
}

/** The environment variable names a service gets, through its anchors and its own lines. */
function environmentOf(name: string): Set<string> {
  const environment = /\n {4}environment:\n((?: {6}.*\n)+)/.exec(service(name))?.[1] ?? '';
  const merged = /^ {6}<<: (.+)$/m.exec(environment)?.[1] ?? '';
  const lines = [...merged.matchAll(/\*([\w-]+)/g)].map((found) => anchorBlock(found[1]!));
  const names = new Set<string>();
  for (const line of [...lines, environment].join('\n').matchAll(/^ +([A-Z][A-Z0-9_]*):/gm))
    names.add(line[1]!);
  return names;
}

/** Memory in MiB from a compose size such as `512m` or `1g`. */
function mebibytes(size: string): number {
  const found = /^(\d+(?:\.\d+)?)([mg])$/.exec(size);
  expect(found, `size ${size}`).not.toBeNull();
  return Number(found![1]) * (found![2] === 'g' ? 1024 : 1);
}

function memoryLimitOf(name: string): number {
  const found = /\n {4}mem_limit: (\S+)/.exec(service(name));
  expect(found, `${name}: mem_limit`).not.toBeNull();
  return mebibytes(found![1]!);
}

const dockerfiles = {
  api: readFileSync(new URL('apps/api/Dockerfile', root), 'utf8'),
  worker: readFileSync(new URL('apps/worker/Dockerfile', root), 'utf8'),
  web: readFileSync(new URL('apps/web/Dockerfile', root), 'utf8'),
};

const APP_SERVICES = ['migrate', 'api', 'worker', 'web'] as const;
const EVERY_SERVICE = ['postgres', ...APP_SERVICES] as const;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

describe('environment and secrets', () => {
  test('the API and the worker require RR_SECRETS_KEY, so compose refuses to start without it', () => {
    for (const name of ['api', 'worker']) expect(environmentOf(name)).toContain('RR_SECRETS_KEY');
    expect(compose).toMatch(/^\s+RR_SECRETS_KEY: \$\{RR_SECRETS_KEY:\?.+\}$/m);
  });

  test('each container gets only the secrets it uses', () => {
    const api = environmentOf('api');
    for (const secret of [
      'DATABASE_URL',
      'SESSION_SECRET',
      'RR_SECRETS_KEY',
      'REPORT_READER_DATABASE_URL',
    ])
      expect(api, `api: ${secret}`).toContain(secret);

    // Webhook signing needs the key; custom reports run only in the API.
    const worker = environmentOf('worker');
    expect(worker).toContain('RR_SECRETS_KEY');
    expect(worker).not.toContain('REPORT_READER_DATABASE_URL');

    // The migrator applies the schema: no session, encryption or reporting secrets.
    const migrate = environmentOf('migrate');
    expect(migrate).toContain('DATABASE_URL');
    for (const secret of ['SESSION_SECRET', 'RR_SECRETS_KEY', 'REPORT_READER_DATABASE_URL'])
      expect(migrate, `migrate: ${secret}`).not.toContain(secret);

    // nginx needs none.
    expect(environmentOf('web').size).toBe(0);
  });

  test('trial administrator credentials are restricted to the one-shot migrator', () => {
    const migrator = service('migrate');
    expect(migrator).toContain('src/migrate-deployment.ts');
    expect(migrator).toContain('RR_TRIAL_BOOTSTRAP: ${RR_TRIAL_BOOTSTRAP:-false}');
    expect(migrator).toContain('RR_TRIAL_ADMIN_PASSWORD: ${RR_TRIAL_ADMIN_PASSWORD:-}');
    for (const name of ['postgres', 'api', 'worker', 'web'])
      expect(environmentOf(name), name).not.toContain('RR_TRIAL_ADMIN_PASSWORD');
  });
});

describe('optional PostgreSQL', () => {
  test('keeps the external path and a pgvector-enabled trial', () => {
    expect(compose).toContain('profiles: [with-postgres, with-mysql]');
    expect(service('postgres')).toMatch(/image: pgvector\/pgvector:0\.\d+\.\d+-pg17@sha256:/);
    expect(compose).toContain('POSTGRES_DB: rr');
    expect(compose).toContain('rr-postgres:/var/lib/postgresql/data');
    expect(compose).toContain('pg_isready');
    expect(compose).toContain('MIGRATOR_DATABASE_URL');
    expect(compose).not.toContain('image: mysql');
    expect(compose).not.toContain('ports: [5432');
  });
});

describe('network exposure', () => {
  test('the plain-HTTP web port listens on loopback unless the operator says otherwise', () => {
    expect(service('web')).toContain("- '${WEB_BIND_ADDRESS:-127.0.0.1}:${WEB_PORT:-8080}:8080'");
    expect(composeKeys).not.toMatch(/WEB_BIND_ADDRESS:-0\.0\.0\.0/);
    for (const name of ['postgres', 'migrate', 'api', 'worker'])
      expect(service(name), name).not.toMatch(/\n {4}ports:/);
  });
});

describe('container hardening', () => {
  test.each(EVERY_SERVICE)('%s has memory, CPU and process limits', (name) => {
    const block = service(name);
    expect(memoryLimitOf(name)).toBeGreaterThan(0);
    expect(block).toMatch(/\n {4}cpus: '?\d+(\.\d+)?'?\n/);
    expect(block).toMatch(/\n {4}pids_limit: \d+\n/);
  });

  test('the app containers leave PostgreSQL and the system room on a 4 GB VM', () => {
    const running = memoryLimitOf('api') + memoryLimitOf('worker') + memoryLimitOf('web');
    expect(running).toBeLessThanOrEqual(2.5 * 1024);
  });

  test.each(EVERY_SERVICE)('%s rotates its logs', (name) => {
    expect(service(name)).toMatch(/\n {4}logging: \*logging\n/);
    const logging = topLevel('x-logging: &logging');
    expect(logging).toContain('driver: json-file');
    expect(logging).toMatch(/max-size: '?\d+m'?/);
    expect(logging).toMatch(/max-file: '?\d+'?/);
  });

  test.each(EVERY_SERVICE)('%s cannot gain privileges', (name) => {
    const block = service(name);
    expect(block).toMatch(/security_opt:\n\s+- no-new-privileges:true/);
    expect(block).toMatch(/cap_drop:\n\s+- ALL/);
  });

  test.each(APP_SERVICES)('%s runs read-only, writing only to tmpfs and its volumes', (name) => {
    const block = service(name);
    expect(block).toMatch(/\n {4}read_only: true\n/);
    expect(block).toMatch(/\n {4}tmpfs:\n\s+- \/tmp/);
    expect(block).not.toMatch(/cap_add:/);
  });

  test('PostgreSQL gets back only the capabilities its entrypoint needs to switch user', () => {
    const capabilities = /cap_add:\n((?:\s+- \w+\n)+)/.exec(service('postgres'));
    expect(capabilities).not.toBeNull();
    const added = [...capabilities![1]!.matchAll(/- (\w+)/g)].map((found) => found[1]).sort();
    expect(added).toEqual(['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID']);
  });
});

describe('images', () => {
  test('every base image is pinned by digest', () => {
    for (const [name, dockerfile] of Object.entries(dockerfiles)) {
      const bases = [...dockerfile.matchAll(/^FROM\s+(\S+)/gm)].map((found) => found[1]!);
      expect(bases.length, name).toBeGreaterThan(0);
      for (const base of bases) expect(base, `${name}: ${base}`).toMatch(DIGEST);
    }
    const postgresImage = /image: (\S+)/.exec(service('postgres'))![1]!;
    expect(postgresImage).toMatch(DIGEST);
  });

  test('nginx is a current stable release (1.30 or later)', () => {
    const nginx = /^FROM nginxinc\/nginx-unprivileged:(\d+)\.(\d+)\.\d+-alpine@/m.exec(
      dockerfiles.web,
    );
    expect(nginx, 'nginx-unprivileged base image').not.toBeNull();
    expect(Number(nginx![1]) * 100 + Number(nginx![2])).toBeGreaterThanOrEqual(130);
    expect(Number(nginx![2]) % 2, 'stable releases have an even minor version').toBe(0);
  });

  test.each(['api', 'worker'] as const)(
    'the %s image installs production dependencies only',
    (name) => {
      expect(dockerfiles[name]).toMatch(/pnpm install --frozen-lockfile --prod --filter/);
    },
  );

  test.each(['api', 'worker', 'db'] as const)(
    'tsx, which runs the TypeScript in production, is a dependency of %s',
    (name) => {
      const folder = name === 'db' ? 'packages/db' : `apps/${name}`;
      const manifest = JSON.parse(
        readFileSync(new URL(`${folder}/package.json`, root), 'utf8'),
      ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      expect(manifest.dependencies?.tsx).toBeDefined();
      expect(manifest.devDependencies?.tsx).toBeUndefined();
    },
  );

  test('the API image includes the read-only spreadsheet role grant script', () => {
    expect(dockerfiles.api).toContain('packages/db/sql packages/db/sql');
  });
});
