// install.sh, the one-command server install, run for real against a fake `docker` on PATH:
// there is no Docker where the tests run. What it can show without one: the checks that stop
// it, the .env it writes (fresh secrets, the right compose files and address, never over an
// existing one), the order of what it asks Docker, and the final message the owner asked for.
// Starting the containers themselves is not tested here.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';

const installer = fileURLToPath(new URL('../install.sh', import.meta.url));
// Git's bash on Windows: the `bash` on PATH there may be WSL's, which runs another system.
const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
const bash = process.platform === 'win32' ? gitBash : 'bash';
const hasBash = process.platform !== 'win32' || existsSync(gitBash);

const FAKE_DOCKER = `#!/usr/bin/env bash
# Answers install.sh like Docker would, and writes down what it was asked.
printf '%s\\n' "$*" >>"$FAKE_DOCKER_LOG"
case "$*" in *" build "*) printf 'build with RR_APP_VERSION=%s\\n' "\${RR_APP_VERSION:-}" >>"$FAKE_DOCKER_LOG" ;; esac
case "$1" in
  info)
    [ "\${FAKE_DAEMON_DOWN:-}" = 1 ] && exit 1
    [ "\${2:-}" = --format ] && printf '%s\\n' "$FAKE_DOCKER_ROOT"
    exit 0 ;;
  compose)
    shift
    [ "$1" = --project-directory ] && shift 2
    case "$1" in
      version) printf '%s\\n' "\${FAKE_COMPOSE_VERSION:-2.29.1}" ;;
      up) exit "\${FAKE_UP_EXIT:-0}" ;;
      ps) case "$*" in *Health*) echo healthy ;; *) echo 'SERVICE  STATE' ;; esac ;;
      exec)
        case "$*" in
          *"test -f"*)
            [ "\${FAKE_WORKER_DOWN:-}" = 1 ] && { echo 'service "worker" is not running' >&2; exit 1; }
            [ "\${FAKE_BACKUP_CLI_MISSING:-0}" = 0 ] && echo present || echo absent
            exit 0 ;;
          *backup-now*) echo 'fake backup-now ran'; exit "\${FAKE_BACKUP_EXIT:-0}" ;;
        esac
        printf '%s\\n' "\${FAKE_INITIAL_ADMIN:-Created the company and its administrator admin.}" ;;
    esac ;;
esac
`;

// Root's `sudo` must never run in a test: this one only writes down that it was asked, then runs
// the command as the test user.
const FAKE_SUDO = `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$FAKE_SUDO_LOG"
exec "$@"
`;

const temp = useTempDir('install-script');
let folder: string;
let log: string;
let meminfo: string;
let fakeBin: string;
let sudoLog: string;
let oldScript: string;
let oldScriptLog: string;

beforeEach(() => {
  folder = join(temp.path, 'axion-flow');
  fakeBin = join(temp.path, 'bin');
  for (const path of [folder, fakeBin]) spawnSync(bash, ['-c', `mkdir -p "$1"`, '_', path]);
  copyFileSync(installer, join(folder, 'install.sh'));
  writeFileSync(join(fakeBin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  log = join(temp.path, 'docker.log');
  writeFileSync(log, '');
  writeFileSync(join(fakeBin, 'sudo'), FAKE_SUDO, { mode: 0o755 });
  sudoLog = join(temp.path, 'sudo.log');
  writeFileSync(sudoLog, '');
  // Where an old install keeps its root script: not there until a test puts one in place.
  oldScript = join(temp.path, 'axion-flow-backup');
  oldScriptLog = join(temp.path, 'old-script.log');
  meminfo = join(temp.path, 'meminfo');
  writeFileSync(meminfo, 'MemTotal:        4012345 kB\nMemFree:         3000000 kB\n');
});

/** Runs install.sh in the copy, without a terminal, with the fake docker first on PATH. */
function install(args: string[], extraEnvironment: Record<string, string> = {}) {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && key.toLowerCase() !== 'path') environment[key] = value;
  environment.PATH = `${fakeBin}${delimiter}${process.env.PATH ?? process.env.Path ?? ''}`;
  const result = spawnSync(bash, [join(folder, 'install.sh'), ...args], {
    cwd: folder,
    input: '',
    encoding: 'utf8',
    env: {
      ...environment,
      FAKE_DOCKER_LOG: log,
      FAKE_DOCKER_ROOT: temp.path,
      AXION_FLOW_MEMINFO: meminfo,
      AXION_FLOW_OLD_BACKUP_SCRIPT: oldScript,
      FAKE_SUDO_LOG: sudoLog,
      ...extraEnvironment,
    },
  });
  return {
    code: result.status,
    output: `${result.stdout}${result.stderr}`,
    dockerCalls: readFileSync(log, 'utf8').split('\n').filter(Boolean),
    sudoCalls: readFileSync(sudoLog, 'utf8').split('\n').filter(Boolean),
  };
}

/** An old install's root script: writes down that it ran. */
function putOldScriptInPlace() {
  writeFileSync(
    oldScript,
    `#!/usr/bin/env bash\necho ran >>"${oldScriptLog.replaceAll('\\', '/')}"\n`,
    {
      mode: 0o755,
    },
  );
}
const oldScriptRan = () => existsSync(oldScriptLog);
const dockerBackupCalls = (calls: string[]) =>
  calls.filter((call) => call.includes('tsx src/backup-now'));

const envPath = () => join(folder, '.env');
const envText = () => readFileSync(envPath(), 'utf8');
const envValue = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(envText())?.[1];

describe.skipIf(!hasBash)('install.sh', () => {
  test('with no options it installs everything and prints the first login', () => {
    const run = install(['--address', '192.0.2.10']);

    expect(run.code, run.output).toBe(0);
    expect(envValue('COMPOSE_FILE')).toBe(
      'docker-compose.yml:docker-compose.bundled-postgres.yml:docker-compose.caddy.yml',
    );
    expect(envValue('PUBLIC_URL')).toBe('https://192.0.2.10');
    expect(envValue('RR_SITE_ADDRESS')).toBe('192.0.2.10');
    expect(envValue('RR_CADDY_CONFIG')).toBe('Caddyfile.internal-tls');
    expect(run.output).toContain('Sistema está pronto para o uso.');
    expect(run.output).toContain('Usuário para primeiro acesso: admin');
    expect(run.output).toContain('Senha: admin');
    expect(run.output).toContain('Obs.! Importante deletar esse usuário, via interface ou banco');
    expect(run.output).toContain('Link de acesso: https://192.0.2.10');
  });

  test('every secret is fresh, 64 hex characters, and the URLs use the database passwords', () => {
    install(['--address', '192.0.2.10']);
    const names = [
      'RR_DB_ADMIN_PASSWORD',
      'RR_DB_MIGRATOR_PASSWORD',
      'RR_DB_APP_PASSWORD',
      'RR_SECRETS_KEY',
    ];
    // Sessions are random tokens stored as hashes: nothing reads SESSION_SECRET any more.
    expect(envValue('SESSION_SECRET')).toBeUndefined();
    const secrets = names.map(envValue);
    for (const [index, secret] of secrets.entries())
      expect(secret, names[index]).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(secrets).size).toBe(names.length);
    expect(envValue('DATABASE_URL')).toBe(
      `postgresql://rr:${envValue('RR_DB_APP_PASSWORD')}@db:5432/rr`,
    );
    expect(envValue('MIGRATOR_DATABASE_URL')).toBe(
      `postgresql://rr_migrator:${envValue('RR_DB_MIGRATOR_PASSWORD')}@db:5432/rr`,
    );
    expect(envText()).not.toMatch(/TRIAL|RR_DOCKER_NODE_ENV/);
    if (process.platform !== 'win32') expect(statSync(envPath()).mode & 0o777).toBe(0o600);
  });

  test('it starts the containers, then creates the company and admin inside the API', () => {
    const run = install(['--address', '192.0.2.10', '--company', 'Agência Fluxo']);

    const compose = run.dockerCalls.filter((call) => call.startsWith('compose'));
    const up = compose.findIndex((call) => / up -d --remove-orphans/.test(call));
    const seed = compose.findIndex((call) => call.includes('src/initial-admin.ts'));
    expect(up).toBeGreaterThanOrEqual(0);
    expect(seed).toBeGreaterThan(up);
    expect(compose[seed]).toContain('exec -T api node --import tsx src/initial-admin.ts');
    expect(compose[seed]).toContain('--company Agência Fluxo');
  });

  test('it numbers its steps and pulls only the images it does not build, then builds, then starts', () => {
    const run = install(['--address', '192.0.2.10']);

    const steps = run.output.match(/^\[\d+\/\d+\] .+$/gm) ?? [];
    expect(steps.map((line) => line.slice(0, 5))).toEqual([
      '[1/5]',
      '[2/5]',
      '[3/5]',
      '[4/5]',
      '[5/5]',
    ]);
    const compose = run.dockerCalls.filter((call) => call.startsWith('compose'));
    const at = (pattern: RegExp) => compose.findIndex((call) => pattern.test(call));
    // A plain "up" would first try to pull rr-api, which is built here: "pull access denied".
    expect(at(/ pull --ignore-buildable$/)).toBeGreaterThanOrEqual(0);
    expect(at(/ build migrate$/)).toBeGreaterThan(at(/ pull --ignore-buildable$/));
    expect(at(/ up -d --remove-orphans$/)).toBeGreaterThan(at(/ build web$/));
    expect(compose.some((call) => / up .*--build/.test(call))).toBe(false);
  });

  test('it builds one image at a time, so a 4 GB server does not run out of memory', () => {
    // Regression (2026-12-07): one `compose build` built the API, worker and web images at once,
    // and a 4 GB server ran out of memory bundling the web app beside two package installs.
    const run = install(['--address', '192.0.2.10']);

    const builds = run.dockerCalls.filter((call) => / build( |$)/.test(call));
    expect(builds.map((call) => call.split(' build ')[1])).toEqual(['migrate', 'worker', 'web']);
  });

  test('the images are built with the commit they come from, for the backup manifest', () => {
    // Regression (Task 11, B4): the manifest's appVersion was always "0.0.0".
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).stdout.trim();
    git('init', '--quiet');
    git('add', 'install.sh');
    const author = ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.test'];
    git(...author, 'commit', '--quiet', '--message', 'Axion Flow');
    const commit = git('describe', '--always', '--dirty');
    expect(commit).toMatch(/^[0-9a-f]{7,}$/);

    const run = install(['--address', '192.0.2.10']);

    const builds = run.dockerCalls.filter((call) => call.startsWith('build with'));
    expect(builds).toEqual(Array(3).fill(`build with RR_APP_VERSION=${commit}`));
  });

  test('outside a git clone the build gets no version, and the worker uses package.json', () => {
    const run = install(['--address', '192.0.2.10']);
    const builds = run.dockerCalls.filter((call) => call.startsWith('build with'));
    expect(builds).toEqual(Array(3).fill('build with RR_APP_VERSION='));
  });

  test('a domain gets a real certificate; another proxy gets no Caddy', () => {
    expect(install(['--domain', 'tasks.example.com']).code).toBe(0);
    expect(envValue('PUBLIC_URL')).toBe('https://tasks.example.com');
    expect(envValue('RR_CADDY_CONFIG')).toBe('Caddyfile');

    writeFileSync(envPath(), '');
    spawnSync(bash, ['-c', 'rm -f "$1"', '_', envPath()]);
    expect(install(['--own-proxy', 'https://tasks.example.com']).code).toBe(0);
    expect(envValue('COMPOSE_FILE')).toBe('docker-compose.yml:docker-compose.bundled-postgres.yml');
    expect(envValue('RR_SITE_ADDRESS')).toBeUndefined();
  });

  test('without e-mail, bots and webhooks there is no RR_SECRETS_KEY', () => {
    expect(install(['--address', '192.0.2.10', '--no-secrets-key']).code).toBe(0);
    expect(envValue('RR_SECRETS_KEY')).toBeUndefined();
  });

  test('it never overwrites an existing .env, and without a terminal does nothing', () => {
    writeFileSync(envPath(), 'PUBLIC_URL=https://kept.example.com\n');
    const run = install(['--address', '192.0.2.10']);

    expect(run.code).toBe(1);
    expect(run.output).toContain('já está instalado');
    expect(run.output).toContain('./install.sh upgrade');
    expect(envText()).toBe('PUBLIC_URL=https://kept.example.com\n');
    expect(run.dockerCalls.some((call) => call.includes(' up '))).toBe(false);
  });

  test('it stops before writing anything on a server too small or without a working Docker', () => {
    writeFileSync(meminfo, 'MemTotal:        2000000 kB\n');
    const small = install(['--address', '192.0.2.10']);
    expect(small.code).toBe(1);
    expect(small.output).toContain('precisa de 4 GB');

    writeFileSync(meminfo, 'MemTotal:        4012345 kB\n');
    const daemonDown = install(['--address', '192.0.2.10'], { FAKE_DAEMON_DOWN: '1' });
    expect(daemonDown.code).toBe(1);
    expect(daemonDown.output).toContain('grupo docker');

    const oldCompose = install(['--address', '192.0.2.10'], { FAKE_COMPOSE_VERSION: 'v2.17.3' });
    expect(oldCompose.code).toBe(1);
    expect(oldCompose.output).toContain('2.20 ou mais novo');
    expect(existsSync(envPath())).toBe(false);
  });

  test('when the containers do not start it says which logs to read', () => {
    const run = install(['--address', '192.0.2.10'], { FAKE_UP_EXIT: '1' });

    expect(run.code).toBe(1);
    expect(run.output).toContain('docker compose logs migrate');
    expect(run.output).not.toContain('Sistema está pronto');
  });

  test('options it cannot use are refused before anything happens', () => {
    for (const args of [
      ['--own-proxy', 'http://tasks.example.com'],
      ['--domain', 'tasks.example.com', '--own-proxy', 'https://tasks.example.com'],
      ['--address', 'servidor'],
      ['--backup-recipient', 'not-an-age-key'],
      ['--unknown'],
    ]) {
      const run = install(args);
      expect(run.code, args.join(' ')).toBe(1);
      expect(run.dockerCalls, args.join(' ')).toEqual([]);
    }
    expect(existsSync(envPath())).toBe(false);
  });

  test('upgrade needs an install, and runs the in-app backup before it updates', () => {
    expect(install(['upgrade']).output).toContain('não está instalado');

    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    const upgraded = install(['upgrade']);
    expect(upgraded.code, upgraded.output).toBe(0);
    const compose = upgraded.dockerCalls.filter((call) => call.startsWith('compose'));
    const backup = compose.findIndex((call) => call.includes('tsx src/backup-now'));
    const up = compose.findIndex((call) => / up -d --remove-orphans/.test(call));
    expect(backup).toBeGreaterThanOrEqual(0);
    expect(up).toBeGreaterThan(backup);
    // A company exists already: no admin / admin lines this time.
    expect(
      install(['upgrade'], { FAKE_INITIAL_ADMIN: 'A company exists already' }).output,
    ).not.toContain('Senha: admin');
  });

  test('upgrade --skip-backup does not back up', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    const upgraded = install(['upgrade', '--skip-backup']);
    expect(upgraded.code, upgraded.output).toBe(0);
    expect(dockerBackupCalls(upgraded.dockerCalls)).toEqual([]);
    expect(upgraded.dockerCalls.some((call) => / up -d --remove-orphans/.test(call))).toBe(true);
  });

  test('upgrade stops when the backup fails, before anything is updated', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    putOldScriptInPlace();
    const run = install(['upgrade'], { FAKE_BACKUP_EXIT: '1' });

    expect(run.code).toBe(1);
    expect(run.output).toContain('O backup falhou');
    expect(run.dockerCalls.some((call) => / (build|up) /.test(call))).toBe(false);
    // A failed backup never falls back to the old script.
    expect(oldScriptRan()).toBe(false);
  });

  test('upgrade with backups not configured runs an old installed script, which stays', () => {
    install(['--address', '192.0.2.10']);
    putOldScriptInPlace();
    const run = install(['upgrade'], { FAKE_BACKUP_EXIT: '2' });

    expect(run.code, run.output).toBe(0);
    expect(oldScriptRan()).toBe(true);
    expect(existsSync(oldScript)).toBe(true);
    expect(run.output).toContain('pode ser removido');
    expect(run.dockerCalls.some((call) => / up -d --remove-orphans/.test(call))).toBe(true);
  });

  test('upgrade with backups not configured and no old script asks, and without a terminal stops', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    const refused = install(['upgrade'], { FAKE_BACKUP_EXIT: '2' });
    expect(refused.code).toBe(1);
    expect(refused.output).toContain('Configurações › Backup');
    expect(refused.output).toContain('--skip-backup');
    expect(refused.dockerCalls.some((call) => / (build|up) /.test(call))).toBe(false);

    // --yes answers "Atualizar sem backup?" with yes.
    const allowed = install(['upgrade', '--yes'], { FAKE_BACKUP_EXIT: '2' });
    expect(allowed.code, allowed.output).toBe(0);
  });

  test('upgrade with backups paused (a restored copy) says so, then goes on as not configured', () => {
    install(['--address', '192.0.2.10']);
    putOldScriptInPlace();
    const run = install(['upgrade'], { FAKE_BACKUP_EXIT: '3' });

    expect(run.code, run.output).toBe(0);
    expect(run.output).toContain('Os backups estão pausados');
    expect(run.output).not.toContain('ainda não estão configurados');
    expect(oldScriptRan()).toBe(true);

    writeFileSync(log, '');
    unlinkSync(oldScript);
    const refused = install(['upgrade'], { FAKE_BACKUP_EXIT: '3' });
    expect(refused.code).toBe(1);
    expect(refused.dockerCalls.some((call) => / (build|up) /.test(call))).toBe(false);
  });

  test('upgrade from a version without in-app backups treats it as not configured', () => {
    // The running worker is the old one: it has no backup-now.ts yet.
    install(['--address', '192.0.2.10']);
    putOldScriptInPlace();
    const run = install(['upgrade'], { FAKE_BACKUP_CLI_MISSING: '1' });

    expect(run.code, run.output).toBe(0);
    expect(dockerBackupCalls(run.dockerCalls)).toEqual([]);
    expect(oldScriptRan()).toBe(true);
  });

  test('upgrade stops when the worker is down, even with --yes, and never takes it for an old one', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    putOldScriptInPlace();
    const run = install(['upgrade', '--yes'], { FAKE_WORKER_DOWN: '1' });

    expect(run.code).toBe(1);
    expect(run.output).toContain('worker não está rodando');
    expect(run.dockerCalls.some((call) => / (build|up) /.test(call))).toBe(false);
    expect(oldScriptRan()).toBe(false);
  });

  test('install again after a first start that failed carries on: no worker, nothing to back up', () => {
    // Regression (Task 11, B1): the first start stopped before the worker ran, and running
    // ./install.sh again as it says stopped at the backup before the update, which needs it.
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    const run = install(['--yes'], { FAKE_WORKER_DOWN: '1' });

    expect(run.code, run.output).toBe(0);
    expect(run.output).toContain('worker não está rodando');
    expect(dockerBackupCalls(run.dockerCalls)).toEqual([]);
    expect(run.dockerCalls.some((call) => / up -d --remove-orphans/.test(call))).toBe(true);
  });

  test('install again over a stopped worker runs an old installed script when there is one', () => {
    install(['--address', '192.0.2.10']);
    putOldScriptInPlace();
    const run = install(['--yes'], { FAKE_WORKER_DOWN: '1' });

    expect(run.code, run.output).toBe(0);
    expect(oldScriptRan()).toBe(true);
  });

  test('backup says the worker is down, not that it is old', () => {
    install(['--address', '192.0.2.10']);
    const run = install(['backup'], { FAKE_WORKER_DOWN: '1' });
    expect(run.code).toBe(1);
    expect(run.output).toContain('worker não está rodando');
    expect(run.output).not.toContain('./install.sh upgrade');
  });

  test('a failing old script stops the upgrade with a message', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(oldScript, '#!/usr/bin/env bash\nexit 7\n', { mode: 0o755 });
    writeFileSync(log, '');
    const run = install(['upgrade'], { FAKE_BACKUP_EXIT: '2' });
    expect(run.code).toBe(1);
    expect(run.output).toContain('falhou');
    expect(run.dockerCalls.some((call) => / (build|up) /.test(call))).toBe(false);
  });

  test('upgrade never removes or rewrites an old installed script or its cron entry', () => {
    install(['--address', '192.0.2.10']);
    putOldScriptInPlace();
    const before = readFileSync(oldScript, 'utf8');
    for (const exit of ['0', '1', '2']) install(['upgrade'], { FAKE_BACKUP_EXIT: exit });
    install(['upgrade', '--skip-backup']);

    expect(readFileSync(oldScript, 'utf8')).toBe(before);
    writeFileSync(sudoLog, '');
    const root = install(['upgrade', '--skip-backup']);
    // Skipping the backup, root is never asked for anything: nothing installed, copied or removed.
    expect(root.sudoCalls).toEqual([]);
    const text = readFileSync(installer, 'utf8');
    expect(text).not.toMatch(/\brm\b[^\n]*(BACKUP|cron)/i);
    expect(text).not.toContain('refresh_backup_script');
  });

  test('install and upgrade leave the owner manual backups, old script and cron entry alone', () => {
    // Stand-ins for /root/axion-backups, /usr/local/sbin/axion-flow-backup and its cron file.
    const manual = join(temp.path, 'axion-backups');
    const cron = join(temp.path, 'axion-flow-backup.cron');
    spawnSync(bash, ['-c', 'mkdir -p "$1"', '_', manual]);
    writeFileSync(join(manual, 'rr-2026-12-01.dump.age'), 'owner data');
    writeFileSync(cron, '30 2 * * * root /usr/local/sbin/axion-flow-backup\n');
    putOldScriptInPlace();
    const snapshot = () =>
      [
        readFileSync(join(manual, 'rr-2026-12-01.dump.age'), 'utf8'),
        readFileSync(cron, 'utf8'),
        readFileSync(oldScript, 'utf8'),
        statSync(oldScript).mtimeMs,
        statSync(cron).mtimeMs,
      ].join('|');
    const before = snapshot();

    for (const args of [
      ['--address', '192.0.2.10'],
      ['upgrade'],
      ['upgrade', '--skip-backup'],
      ['backup'],
    ]) {
      for (const exit of ['0', '2'])
        install(args, { FAKE_BACKUP_EXIT: exit, FAKE_INITIAL_ADMIN: 'A company exists already' });
      expect(snapshot(), args.join(' ')).toBe(before);
    }
    expect(existsSync(join(manual, 'rr-2026-12-01.dump.age'))).toBe(true);

    // And nothing new runs by itself: no cron entry, systemd unit or timer is ever created.
    const text = readFileSync(installer, 'utf8');
    expect(text).not.toContain('axion-backups');
    expect(text).not.toMatch(/\b(mv|cp|ln|install)\b[^\n]*(sbin|cron)/);
    expect(text).not.toMatch(/crontab|systemctl|\.timer|\.service|\/etc\/systemd/);
  });

  test('install no longer writes the root backup script or the cron entry, and points to the tab', () => {
    const run = install(['--address', '192.0.2.10']);

    expect(run.code, run.output).toBe(0);
    expect(run.sudoCalls).toEqual([]);
    expect(run.output).not.toContain('Backup noturno instalado');
    expect(run.output).toContain('Configurações › Backup');
    expect(readFileSync(installer, 'utf8')).not.toMatch(/\btee\b[^\n]*BACKUP_CRON|cron\.d\/axion/);
  });

  test('--backup-recipient is gone: it says where backups are set up and stops', () => {
    for (const args of [
      ['--backup-recipient', `age1${'q'.repeat(58)}`],
      ['upgrade', '--backup-recipient', `age1${'q'.repeat(58)}`],
    ]) {
      const run = install(args);
      expect(run.code, args.join(' ')).not.toBe(0);
      expect(run.output).toContain('Configurações › Backup');
      expect(run.dockerCalls).toEqual([]);
      expect(run.sudoCalls).toEqual([]);
    }
    expect(existsSync(envPath())).toBe(false);
    expect(install(['--help']).output).not.toContain('--backup-recipient');
  });

  test('backup runs the in-app backup in the worker and passes on its exit code', () => {
    install(['--address', '192.0.2.10']);
    writeFileSync(log, '');
    const done = install(['backup']);
    expect(done.code, done.output).toBe(0);
    expect(done.dockerCalls.find((call) => call.includes('tsx src/backup-now'))).toMatch(
      /exec -T --workdir \/app\/apps\/worker worker node --import tsx src\/backup-now\.ts$/,
    );
    expect(done.output).toContain('Backup concluído');
    expect(done.sudoCalls).toEqual([]);

    const failed = install(['backup'], { FAKE_BACKUP_EXIT: '1' });
    expect(failed.code).toBe(1);
    expect(failed.output).toContain('O backup falhou');

    const notConfigured = install(['backup'], { FAKE_BACKUP_EXIT: '2' });
    expect(notConfigured.code).toBe(2);
    expect(notConfigured.output).toContain('Configurações › Backup');

    const paused = install(['backup'], { FAKE_BACKUP_EXIT: '3' });
    expect(paused.code).toBe(3);
    expect(paused.output).toContain('Os backups estão pausados');
    expect(paused.output).not.toContain('ainda não estão configurados');
    expect(paused.output).not.toContain('./install.sh upgrade');
  });

  test('backup says so when the running worker is too old to have it', () => {
    install(['--address', '192.0.2.10']);
    const run = install(['backup'], { FAKE_BACKUP_CLI_MISSING: '1' });
    expect(run.code).toBe(1);
    expect(run.output).toContain('./install.sh upgrade');
    expect(dockerBackupCalls(run.dockerCalls)).toEqual([]);
  });
});
