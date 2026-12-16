// The production compose file and Dockerfiles, read as text: there is no Docker on the machines
// that run the tests.
// - Regression: the shared environment once left RR_SECRETS_KEY out, so a Docker install could not
//   save the SMTP password or a profile's API credentials (README, "Self-host on a server").
// - Regression (owner, 2026-12-07): RR_SECRETS_KEY is optional. An install without e-mail, bot or
//   API credentials and webhooks must start without it, so compose passes it but never requires it.
// - Hardening for a small VM that also runs PostgreSQL: loopback-only web port, resource limits,
//   read-only containers without capabilities, rotated logs, images pinned by digest, production
//   dependencies only, and each container gets only the secrets it uses.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseTrialBootstrap } from './deployment-bootstrap.js';
// @ts-expect-error: plain JavaScript run by the images before tsx exists; it has no types.
import { withoutScripts } from '../../../deploy/docker/dependency-manifests.mjs';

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

/** A Dockerfile as the checks read it: LF line ends, as git gives Linux but not a Windows checkout. */
function dockerfile(path: string): string {
  return readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
}

const dockerfiles = {
  api: dockerfile('apps/api/Dockerfile'),
  worker: dockerfile('apps/worker/Dockerfile'),
  web: dockerfile('apps/web/Dockerfile'),
};

const APP_SERVICES = ['migrate', 'api', 'questions', 'worker', 'restore', 'web'] as const;
const EVERY_SERVICE = ['postgres', ...APP_SERVICES] as const;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

describe('environment and secrets', () => {
  test('the API and the worker get RR_SECRETS_KEY when .env sets it', () => {
    for (const name of ['api', 'worker']) expect(environmentOf(name)).toContain('RR_SECRETS_KEY');
  });

  test('compose starts without RR_SECRETS_KEY: it is passed, empty when unset, never required', () => {
    expect(composeKeys).toMatch(/^\s+RR_SECRETS_KEY: \$\{RR_SECRETS_KEY:-\}$/m);
    expect(composeKeys).not.toMatch(/RR_SECRETS_KEY:\?/);
    const bundled = readFileSync(new URL('docker-compose.bundled-postgres.yml', root), 'utf8');
    expect(bundled).not.toMatch(/RR_SECRETS_KEY:\?/);
  });

  test('a key change works in compose: the previous key is passed, empty when unset', () => {
    for (const name of ['api', 'worker']) {
      expect(environmentOf(name)).toContain('RR_SECRETS_KEY_PREVIOUS');
    }
    expect(composeKeys).toMatch(/^\s+RR_SECRETS_KEY_PREVIOUS: \$\{RR_SECRETS_KEY_PREVIOUS:-\}$/m);
  });

  test('an import started in Configurações › Importar resumes after the API is recreated', () => {
    // RR_RUNRUNIT_DIR holds its progress: a named volume, created by the image for its user.
    const api = service('api');
    expect(api).toMatch(/\n\s+RR_RUNRUNIT_DIR: \/var\/lib\/rr\/runrunit\n/);
    expect(api).toMatch(/\n\s+- rr-runrunit:\/var\/lib\/rr\/runrunit\n/);
    expect(composeKeys).toMatch(/^volumes:[\s\S]*\n {2}rr-runrunit:\n/m);
    expect(dockerfiles.api).toMatch(/mkdir -p [^\n]*\/var\/lib\/rr\/runrunit/);
    expect(dockerfiles.api).toMatch(/chown node:node [^\n]*\/var\/lib\/rr\/runrunit/);
  });

  test('the lag log outlives the API container, in a volume its user can write', () => {
    const api = service('api');
    expect(api).toMatch(/\n\s+RR_LAG_LOG_DIR: \/var\/lib\/rr\/lag-log\n/);
    expect(api).toMatch(/\n\s+- rr-lag-log:\/var\/lib\/rr\/lag-log\n/);
    expect(composeKeys).toMatch(/^volumes:[\s\S]*\n {2}rr-lag-log:\n/m);
    expect(dockerfiles.api).toMatch(/mkdir -p [^\n]*\/var\/lib\/rr\/lag-log/);
    expect(dockerfiles.api).toMatch(/chown node:node [^\n]*\/var\/lib\/rr\/lag-log/);
  });

  test('the in-app backups: the worker writes the rr-backups volume, the api only reads it', () => {
    for (const name of ['api', 'worker'])
      expect(environmentOf(name), name).toContain('RR_BACKUPS_DIR');
    expect(composeKeys).toMatch(/^\s+RR_BACKUPS_DIR: \/var\/lib\/rr\/backups$/m);
    expect(service('worker')).toMatch(/\n\s+- rr-backups:\/var\/lib\/rr\/backups\n/);
    expect(service('api')).toMatch(/\n\s+- rr-backups:\/var\/lib\/rr\/backups:ro\n/);
    expect(composeKeys).toMatch(/^volumes:[\s\S]*\n {2}rr-backups:\n/m);
    // The worker's root filesystem stays read-only; only the volume is writable.
    expect(service('worker')).toMatch(/\n {4}read_only: true\n/);
    // The api starts first and initialises the shared volume, so both images create the folder
    // owned by node (a root-owned volume would make every backup fail).
    for (const image of ['api', 'worker'] as const) {
      expect(dockerfiles[image], image).toMatch(/mkdir -p [^\n]*\/var\/lib\/rr\/backups/);
      expect(dockerfiles[image], image).toMatch(/chown node:node [^\n]*\/var\/lib\/rr\/backups/);
    }
    // The bundled override adds no volumes to api or worker, so it cannot undo the :ro.
    expect(readFileSync(new URL('docker-compose.bundled-postgres.yml', root), 'utf8')).not.toMatch(
      /rr-backups/,
    );
  });

  test('the worker image has every tool the backup calls, and the build fails without one', () => {
    const worker = dockerfiles.worker;
    const install = /apt-get install [^\n]*postgresql-client-17[^\n]*/.exec(worker)?.[0] ?? '';
    for (const name of ['postgresql-client-17', 'postgresql-client-18', 'util-linux', 'coreutils'])
      expect(install, name).toContain(name);
    expect(install).toContain('--no-install-recommends');
    // Signed repository: the key is downloaded over HTTPS, its fingerprint is checked, signed-by.
    expect(worker).toContain('https://www.postgresql.org/media/keys/ACCC4CF8.asc');
    expect(worker).toContain('B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8');
    expect(worker).toMatch(
      /deb \[signed-by=\/usr\/share\/keyrings\/[^\]]+\] https:\/\/apt\.postgresql\.org/,
    );
    expect(worker).toContain('rm -rf /var/lib/apt/lists/*');
    // A broken image fails to build.
    expect(worker).toMatch(/RUN command -v nice && command -v ionice/);
    for (const major of ['17', '18'])
      for (const tool of ['pg_dump', 'pg_restore'])
        expect(worker).toContain(`/usr/lib/postgresql/${major}/bin/${tool} --version`);
    // Still not root at run time.
    expect(worker).toMatch(/\nUSER node\n/);
  });

  test('the worker image knows the version it was built from, for the backup manifest', () => {
    // Regression (Task 11, B4): the manifest's appVersion was always "0.0.0".
    expect(service('worker')).toMatch(
      /\n {4}build:\n(?: {6}.*\n)* {6}args:\n {8}RR_APP_VERSION: \$\{RR_APP_VERSION:-\}\n/,
    );
    // Declared in the final stage, the one that runs, and kept in its environment.
    const finalStage = dockerfiles.worker.slice(dockerfiles.worker.lastIndexOf('\nFROM '));
    expect(finalStage).toMatch(/\nARG RR_APP_VERSION=\n/);
    expect(finalStage).toMatch(/\nENV RR_APP_VERSION=\$RR_APP_VERSION\n/);
  });

  test('each container gets only the secrets it uses', () => {
    const api = environmentOf('api');
    for (const secret of ['DATABASE_URL', 'RR_SECRETS_KEY', 'REPORT_READER_DATABASE_URL'])
      expect(api, `api: ${secret}`).toContain(secret);

    // Webhook signing needs the key; custom reports run only in the API.
    const worker = environmentOf('worker');
    expect(worker).toContain('RR_SECRETS_KEY');
    expect(worker).not.toContain('REPORT_READER_DATABASE_URL');

    // Questions only read: nothing to encrypt, no files, no custom reports.
    const questions = environmentOf('questions');
    expect(questions).toContain('DATABASE_URL');
    for (const secret of ['RR_SECRETS_KEY', 'REPORT_READER_DATABASE_URL', 'RR_FILES_DIR'])
      expect(questions, `questions: ${secret}`).not.toContain(secret);

    // The restore program replaces the tables: what is encrypted stays so.
    const restore = environmentOf('restore');
    for (const name of ['DATABASE_URL', 'RR_FILES_DIR', 'RR_BACKUPS_DIR'])
      expect(restore).toContain(name);
    for (const secret of ['RR_SECRETS_KEY', 'REPORT_READER_DATABASE_URL'])
      expect(restore, `restore: ${secret}`).not.toContain(secret);

    // The migrator applies the schema: no session, encryption or reporting secrets.
    const migrate = environmentOf('migrate');
    expect(migrate).toContain('DATABASE_URL');
    for (const secret of ['RR_SECRETS_KEY', 'REPORT_READER_DATABASE_URL'])
      expect(migrate, `migrate: ${secret}`).not.toContain(secret);

    // nginx needs none.
    expect(environmentOf('web').size).toBe(0);
  });

  test('trial administrator credentials are restricted to the one-shot migrator', () => {
    const migrator = service('migrate');
    expect(migrator).toContain('src/migrate-deployment.ts');
    expect(migrator).toContain('RR_TRIAL_BOOTSTRAP: ${RR_TRIAL_BOOTSTRAP:-false}');
    expect(migrator).toContain('RR_TRIAL_ADMIN_PASSWORD: ${RR_TRIAL_ADMIN_PASSWORD:-}');
    for (const name of ['postgres', 'api', 'questions', 'worker', 'restore', 'web'])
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

// The API converts old permission profiles as it starts, before it answers /health
// (maintenance/convert-profiles-to-reaches.ts). A worker that ran before that would refuse the
// automations of people whose profile still held the old switches.
describe('start order', () => {
  test('the worker waits for the API to be healthy, which it is only after its conversions', () => {
    expect(service('worker')).toMatch(
      /\n {4}depends_on:\n(?: {6}.*\n)* {6}api:\n {8}condition: service_healthy\n/,
    );
    expect(dockerfiles.api).toMatch(/HEALTHCHECK [\s\S]*\/api\/v1\/health/);
    const start = readFileSync(new URL('apps/api/src/server.ts', root), 'utf8');
    const converts = start.indexOf('await convertProfilesOfEveryCompany(');
    expect(converts).toBeGreaterThan(0);
    expect(start.indexOf('await listenUntilStopped(')).toBeGreaterThan(converts);
  });
});

describe('network exposure', () => {
  test('the plain-HTTP web port listens on loopback unless the operator says otherwise', () => {
    expect(service('web')).toContain("- '${WEB_BIND_ADDRESS:-127.0.0.1}:${WEB_PORT:-8080}:8080'");
    expect(composeKeys).not.toMatch(/WEB_BIND_ADDRESS:-0\.0\.0\.0/);
    for (const name of ['postgres', 'migrate', 'api', 'questions', 'worker', 'restore'])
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

  test('the app containers leave PostgreSQL and the system room on a 6 GB VM', () => {
    const running = ['api', 'questions', 'worker', 'restore', 'web'].map(memoryLimitOf);
    expect(running.reduce((sum, limit) => sum + limit, 0)).toBeLessThanOrEqual(3.5 * 1024);
  });

  // Owner, 2026-12-11: "a user asking questions CANNOT impact the other users experience".
  test('questions run in a container of their own, last in line for the processors', () => {
    expect(service('api')).toMatch(/\n\s+RR_QUESTIONS_URL: http:\/\/questions:3000\n/);
    const questions = service('questions');
    expect(questions).toContain('src/questions/server.ts');
    expect(questions).toMatch(/image: rr-api\n\s+pull_policy: never\n/);
    expect(Number(/\n {4}cpu_shares: (\d+)\n/.exec(questions)?.[1])).toBeLessThan(1024);
    // The app starts and goes on without it.
    expect(service('api')).not.toMatch(/depends_on:[\s\S]*questions:/);
  });

  // Restaurar backup (owner, 2026-12-16): the migrator's login is for a program of its own.
  test('backups are restored in a container of their own, the only one that may change tables', () => {
    expect(service('api')).toMatch(/\n\s+RR_RESTORE_URL: http:\/\/restore:3000\n/);
    const restore = service('restore');
    expect(restore).toContain('src/restore-server.ts');
    expect(restore).toMatch(/image: rr-worker\n\s+pull_policy: never\n/);
    expect(restore).toContain('DATABASE_URL: ${MIGRATOR_DATABASE_URL:-${DATABASE_URL}}');
    for (const name of ['api', 'questions', 'worker'])
      expect(service(name), name).not.toContain('MIGRATOR_DATABASE_URL');
    // It writes backups and files where the worker does; the api still only reads backups.
    for (const volume of ['rr-files:/var/lib/rr/files', 'rr-backups:/var/lib/rr/backups'])
      expect(restore).toContain(`- ${volume}\n`);
    expect(service('api')).toContain('- rr-backups:/var/lib/rr/backups:ro\n');
    // The app starts and goes on without it.
    expect(service('api')).not.toMatch(/depends_on:[\s\S]*restore:/);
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

  test('the API image, built here by migrate, is never pulled from a registry', () => {
    // Found on a real install: `compose pull --ignore-buildable` still tried Docker Hub for
    // rr-api (api has no build section of its own) and failed with "pull access denied".
    expect(service('migrate')).toMatch(/build:[\s\S]*image: rr-api\n/);
    expect(service('api')).not.toMatch(/build:/);
    expect(service('api')).toMatch(/image: rr-api\n\s+pull_policy: never\n/);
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

  // Regression (owner, 2026-12-10): adding one script line to a package.json reinstalled every
  // dependency in all three images, about 3 GB of build cache per deploy.
  describe('a script change never reinstalls the dependencies', () => {
    const manifest = (scripts: Record<string, string>) =>
      JSON.stringify({ name: '@rr/api', type: 'module', scripts, dependencies: { tsx: '4.0.0' } });

    test('manifests that differ only in their scripts give the install the same input', () => {
      const before = withoutScripts(manifest({ dev: 'tsx watch src/server.ts' }));
      const after = withoutScripts(manifest({ dev: 'tsx watch src/server.ts', reimport: 'tsx x' }));
      expect(after).toBe(before);
      expect(JSON.parse(before)).toEqual({
        name: '@rr/api',
        type: 'module',
        dependencies: { tsx: '4.0.0' },
      });
    });

    test.each(['api', 'worker', 'web'] as const)(
      'the %s image installs from the manifests without scripts',
      (name) => {
        const installStage = dockerfiles[name].slice(
          0,
          dockerfiles[name].search(/^RUN pnpm install/m),
        );
        expect(installStage).toMatch(/node \/tools\/dependency-manifests\.mjs \/manifests/);
        expect(installStage).toMatch(/^COPY --from=manifests \/manifests\/ \.\/$/m);
        // The install stage itself never reads a package.json straight from the project.
        const stages = installStage.split(/^FROM /m);
        const lastStage = stages[stages.length - 1]!;
        expect(lastStage).not.toMatch(/^COPY [^\n]*package\.json/m);
      },
    );
  });

  test('the API image includes the read-only spreadsheet role grant script', () => {
    expect(dockerfiles.api).toContain('packages/db/sql packages/db/sql');
  });
});

// The bundled PostgreSQL for production (docker-compose.bundled-postgres.yml, read together with
// docker-compose.yml): what it must never do, whatever .env says. The SQL it runs is checked on
// a real server in packages/db/src/bundled-postgres-roles.test.ts.
describe('bundled PostgreSQL', () => {
  const readRootFile = (path: string) =>
    readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
  const bundled = readRootFile('docker-compose.bundled-postgres.yml');
  const bundledKeys = bundled.replace(/^[ \t]*#.*\n/gm, '');
  const pgHba = readRootFile('deploy/postgres/pg_hba.conf');
  const pgHbaRules = pgHba.split('\n').filter((line) => line.trim() && !line.startsWith('#'));
  const firstStart = readRootFile('deploy/postgres/initdb/10-axion-flow.sh');
  const runtimeGrants = readRootFile('deploy/postgres/grant-runtime-role.sql');
  const backup = readRootFile('deploy/backup.sh');
  // install.sh puts Caddy in front for HTTPS, on the same server.
  const caddyKeys = readRootFile('docker-compose.caddy.yml').replace(/^[ \t]*#.*\n/gm, '');
  const caddyService = /\n {2}caddy:\n((?: {4}.*\n|\n)+)/.exec(caddyKeys)![1]!;

  /** A service's block in the bundled file, or '' when the file does not change that service. */
  function bundledService(name: string): string {
    const start = bundledKeys.indexOf(`\n  ${name}:\n`);
    if (start < 0) return '';
    const rest = bundledKeys.slice(start + 1);
    const end = rest.slice(1).search(/\n {2}[a-z-]+:\n|\n[a-z]/);
    return end < 0 ? rest : rest.slice(0, end + 1);
  }

  function bundledEnvironment(name: string): string {
    return /\n {4}environment:\n((?: {6}.*\n)+)/.exec(bundledService(name))?.[1] ?? '';
  }

  /** The memory limit a service runs with: the bundled file's, else docker-compose.yml's. */
  function runningMemoryLimit(name: string): number {
    const block = name === 'caddy' ? caddyService : bundledService(name);
    const found = /\n {4}mem_limit: (\S+)/.exec(block);
    return found ? mebibytes(found[1]!) : memoryLimitOf(name);
  }

  /** A `--name=value` setting of the database server's command line. */
  function serverSetting(name: string): string {
    const found = new RegExp(`\\n {6}- --${name}=(\\S+)\\n`).exec(bundledService('db'));
    expect(found, `db: --${name}`).not.toBeNull();
    return found![1]!;
  }

  test('runs the trial’s PostgreSQL 17 image with pgvector, pinned to the same digest', () => {
    const image = (name: string) => /\n {4}image: (\S+)/.exec(bundledService(name))?.[1];
    const trialImage = /image: (\S+)/.exec(service('postgres'))![1]!;
    expect(image('db')).toBe(trialImage);
    expect(image('db-grants')).toBe(trialImage);
    expect(trialImage).toMatch(DIGEST);
  });

  test('never publishes the database on a host port', () => {
    expect(bundledKeys).not.toMatch(/\n {4}(ports|network_mode):/);
    // docker-compose.yml publishes nothing but the web port either.
    expect(composeKeys.match(/\n {4}ports:/g)).toHaveLength(1);
    expect(serverSetting('listen_addresses')).toBe('*');
  });

  test('points every app container at the bundled server, with its own role', () => {
    expect(bundledEnvironment('migrate')).toContain(
      'DATABASE_URL: postgresql://rr_migrator:${RR_DB_MIGRATOR_PASSWORD:?',
    );
    for (const name of ['api', 'questions', 'worker'])
      expect(bundledEnvironment(name), name).toContain(
        'DATABASE_URL: postgresql://rr:${RR_DB_APP_PASSWORD:?',
      );
    for (const name of ['migrate', 'restore'])
      expect(bundledEnvironment(name), name).toContain(
        'DATABASE_URL: postgresql://rr_migrator:${RR_DB_MIGRATOR_PASSWORD:?',
      );
    for (const name of ['migrate', 'api', 'questions', 'worker', 'restore'])
      expect(bundledEnvironment(name), name).toMatch(
        /DATABASE_URL: postgresql:\/\/[^\n@]+@db:5432\/rr\n/,
      );
  });

  test('never bootstraps the trial and always runs in production', () => {
    const migrate = bundledEnvironment('migrate');
    expect(migrate).toContain("RR_TRIAL_BOOTSTRAP: 'false'");
    expect(migrate).toContain("RR_TRIAL_ADMIN_PASSWORD: ''");
    for (const name of ['migrate', 'api', 'questions', 'worker', 'restore'])
      expect(bundledEnvironment(name), name).toContain('NODE_ENV: production');
    expect(bundled).not.toContain('trial-admin');
    // The database's own scripts make roles, never a person or a company.
    for (const text of [firstStart, runtimeGrants]) expect(text).not.toMatch(/trial|INSERT INTO/i);
  });

  test('the trial bootstrap refuses the bundled server even when switched on', () => {
    const asked = {
      RR_TRIAL_BOOTSTRAP: 'true',
      RR_TRIAL_ADMIN_PASSWORD: 'a-long-enough-password',
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://rr_migrator:password@db:5432/rr',
    };
    expect(() => parseTrialBootstrap(asked)).toThrow(/local development Compose database/);
  });

  test('the app starts only after the runtime role got its narrow grants', () => {
    const grants = bundledService('db-grants');
    expect(grants).toContain('--file=/etc/axion-flow-db/grant-runtime-role.sql');
    expect(grants).toContain('--single-transaction');
    expect(grants).toContain('PGUSER: rr_migrator');
    expect(grants).toMatch(/migrate:\n\s+condition: service_completed_successfully/);
    for (const name of ['api', 'questions', 'worker'])
      expect(bundledService(name), name).toMatch(
        /db-grants:\n\s+condition: service_completed_successfully/,
      );
    expect(bundledService('migrate')).toMatch(/db:\n\s+condition: service_healthy/);
  });

  test('the worker waits for the API here too, and Caddy’s file starts neither', () => {
    expect(bundledService('worker')).toMatch(/\n {6}api:\n {8}condition: service_healthy\n/);
    expect(caddyKeys).not.toMatch(/\n {2}(api|worker):\n/);
  });

  test('the runtime role gets rows only, and on events only new rows and dispatched_at', () => {
    expect(runtimeGrants).toMatch(/^REVOKE UPDATE, DELETE, TRUNCATE ON events FROM :"app_role";$/m);
    expect(runtimeGrants).toMatch(/^GRANT UPDATE \(dispatched_at\) ON events TO :"app_role";$/m);
    expect(runtimeGrants.indexOf('REVOKE UPDATE')).toBeLessThan(
      runtimeGrants.indexOf('GRANT UPDATE (dispatched_at)'),
    );
    expect(runtimeGrants).not.toMatch(/GRANT (ALL|CREATE|TRUNCATE|TEMPORARY)/);
  });

  test('lets each role in only from where it works, with SCRAM passwords', () => {
    expect(bundledService('db')).toContain('--hba_file=/etc/axion-flow-db/pg_hba.conf');
    expect(serverSetting('password_encryption')).toBe('scram-sha-256');
    for (const rule of pgHbaRules) {
      expect(rule).toMatch(/\s(peer|scram-sha-256)$/);
      expect(rule).not.toMatch(/0\.0\.0\.0\/0|::\/0|\sall\s+(scram|peer)/);
    }
    expect(pgHbaRules).toEqual([
      expect.stringMatching(/^local\s+all\s+postgres\s+peer$/),
      expect.stringMatching(/^host\s+rr\s+postgres\s+127\.0\.0\.1\/32\s+scram-sha-256$/),
      expect.stringMatching(
        /^host\s+rr\s+rr,rr_migrator,rr_report_reader\s+samenet\s+scram-sha-256$/,
      ),
    ]);
  });

  test('the first start reads the passwords from .env without putting them on a command line', () => {
    expect(bundledEnvironment('db')).toContain(
      'RR_DB_MIGRATOR_PASSWORD: ${RR_DB_MIGRATOR_PASSWORD:?',
    );
    expect(bundledEnvironment('db')).toContain('RR_DB_APP_PASSWORD: ${RR_DB_APP_PASSWORD:?');
    expect(firstStart).toContain('\\getenv migrator_password RR_DB_MIGRATOR_PASSWORD');
    expect(firstStart).toContain('\\getenv app_password RR_DB_APP_PASSWORD');
    expect(firstStart).not.toMatch(/--set=\w*password/);
    expect(bundledService('db')).toContain(
      './deploy/postgres/initdb:/docker-entrypoint-initdb.d:ro',
    );
  });

  test('PostgreSQL is tuned for a small server shared with the app', () => {
    expect(serverSetting('shared_buffers')).toBe('1GB');
    const workMem = Number(/^(\d+)MB$/.exec(serverSetting('work_mem'))![1]);
    expect(workMem).toBeGreaterThanOrEqual(8);
    expect(workMem).toBeLessThanOrEqual(16);
    expect(Number(serverSetting('max_connections'))).toBeLessThanOrEqual(60);
    // shared_buffers, plus connections, maintenance and autovacuum, inside its own limit.
    expect(runningMemoryLimit('db')).toBeGreaterThanOrEqual(1024 + 512);
  });

  test('memory limits keep the database, api, questions, worker and nginx from starving each other', () => {
    for (const name of ['db', 'db-grants']) {
      const block = bundledService(name);
      expect(block, name).toMatch(/\n {4}mem_limit: \d+[mg]\n/);
      expect(block, name).toMatch(/\n {4}cpus: '?\d+(\.\d+)?'?\n/);
      expect(block, name).toMatch(/\n {4}pids_limit: \d+\n/);
    }
    const running = ['db', 'api', 'questions', 'worker', 'web', 'caddy'].map(runningMemoryLimit);
    // At least 1.5 GB of the 6 GB stay with the kernel, Docker, SSH and the building of versions.
    expect(running.reduce((sum, limit) => sum + limit, 0)).toBeLessThanOrEqual(6144 - 1536);
  });

  test('the worker keeps the memory docker-compose.yml gives it for indexing with the search model', () => {
    // At 768 MB the worker sat at its limit while an import was indexed, and notifications waited
    // minutes behind it (owner's report, 2026-12-08).
    expect(runningMemoryLimit('worker')).toBeGreaterThanOrEqual(memoryLimitOf('worker'));
  });

  test.each(['db', 'db-grants'])('%s cannot gain privileges and rotates its logs', (name) => {
    const block = bundledService(name);
    expect(block).toMatch(/security_opt:\n\s+- no-new-privileges:true/);
    expect(block).toMatch(/cap_drop:\n\s+- ALL/);
    expect(block).toMatch(/\n {4}logging: \*logging\n/);
  });

  test('Caddy publishes only HTTP and HTTPS, pinned, hardened and limited', () => {
    expect(caddyService).toMatch(/^ {4}image: caddy:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}\n/m);
    const ports = [...caddyService.matchAll(/^ {6}- '(\d+:\d+(?:\/udp)?)'$/gm)].map(
      (found) => found[1],
    );
    expect(ports).toEqual(['80:80', '443:443', '443:443/udp']);
    expect(caddyService).toMatch(/security_opt:\n\s+- no-new-privileges:true/);
    expect(caddyService).toMatch(/cap_drop:\n\s+- ALL/);
    expect(caddyService).toMatch(/cap_add:\n\s+- NET_BIND_SERVICE\n {4}[a-z]/);
    expect(caddyService).toMatch(/\n {4}read_only: true\n/);
    expect(caddyService).toMatch(/\n {4}logging: \*logging\n/);
    expect(caddyService).toMatch(/\n {4}pids_limit: \d+\n/);
    expect(caddyService).toContain(
      './deploy/caddy/${RR_CADDY_CONFIG:-Caddyfile}:/etc/caddy/Caddyfile:ro',
    );
  });

  test('the nightly backup never writes the database or the files unencrypted', () => {
    expect(backup).toContain('set -euo pipefail');
    expect(backup).toContain('umask 077');
    expect(backup).toMatch(/pg_dump --format=custom rr \|\n\s+age --encrypt --recipients-file/);
    expect(backup).toMatch(/tar --create [^\n]+ \|\n\s+age --encrypt --recipients-file/);
    // Every file it writes comes out of age.
    for (const line of backup.split('\n').filter((text) => />"\$/.test(text)))
      expect(line).toMatch(/^\s+age --encrypt/);
  });
});
