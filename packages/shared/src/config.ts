// No Node built-ins here: this package also runs in the browser (see browser-safe.regression.test.ts).
import { z } from 'zod';

export type Config = {
  databaseUrl: string;
  publicUrl: string;
  port: number;
  companyTimezone: string;
  nodeEnv: 'development' | 'test' | 'production';
  /** Folder that holds uploaded files (attachments); relative to the working directory unless
   * absolute. The API's FileStore makes it absolute. */
  filesDir: string;
  /**
   * RR_RUNRUNIT_DIR: where the Runrun.it import (Configurações › Importar and
   * `pnpm import:runrunit`) keeps Runrun.it's answers and its progress, so a stopped run
   * continues; relative to the working directory unless absolute.
   */
  runrunitDir: string;
  /**
   * RR_LAG_LOG_DIR: where the API writes the lag log, a line for each slow moment
   * (apps/api/src/performance/lag-log.ts). Null when unset: nothing is measured or written.
   */
  lagLogDir: string | null;
  /**
   * RR_QUESTIONS_URL: the questions program (apps/api/src/questions/server.ts), which answers
   * Perguntar and holds the search model apart from the API. Null when unset: the API does both
   * itself, which is enough for development.
   */
  questionsUrl: string | null;
  /**
   * RR_RESTORE_URL: the restore program (apps/worker/src/restore-server.ts), which replaces the
   * database with a backup's. Null when unset: Restaurar backup is not offered.
   */
  restoreUrl: string | null;
  /**
   * Key that encrypts secrets stored in the database (the company's SMTP password), 32 bytes as
   * 64 hex characters; null when unset, and then nothing secret can be saved (the API says so).
   */
  secretsKey: string | null;
  /**
   * RR_SECRETS_KEY_PREVIOUS: keys that were RR_SECRETS_KEY before a key change, comma-separated.
   * They only decrypt values they wrote; everything saved from now on uses `secretsKey`.
   */
  previousSecretsKeys: string[];
  /**
   * How Relatórios › Personalizados connects to run people's SQL: as the read-only reporting role
   * (`pnpm report-reader`, docs/database.md), never as the app's own user. Null when unset, and
   * then custom reports can be saved but not run (the screen explains how to set it up).
   */
  reportReaderDatabaseUrl: string | null;
  /**
   * The proxies whose X-Forwarded-For the API believes (TRUST_PROXY): addresses, networks such as
   * `172.18.0.0/16`, or the names `loopback`, `linklocal` and `uniquelocal` (the private networks,
   * where Docker puts the bundled nginx). Empty: no proxy is trusted, and the client is the address
   * of the connection. Default `loopback` and `uniquelocal`.
   */
  trustedProxies: string[];
  /**
   * RR_SMTP_ALLOW_PRIVATE: whether the company's SMTP gateway may be on a private or local
   * address (a relay on the same network). Off by default: like webhooks, e-mail goes only to
   * public addresses, so the gateway settings cannot reach the server's own network.
   */
  smtpAllowPrivate: boolean;
  /**
   * RR_BACKUPS_DIR: folder for the backups kept on this server (Configurações › Backups);
   * relative to the working directory unless absolute. Always age-encrypted files.
   */
  backupsDir: string;
  /**
   * RR_BACKUPS_ALLOW_LOCAL: whether a backup destination (SFTP, S3) may be on a loopback address,
   * for local tests. Off by default, so the destination settings cannot reach the server itself.
   * It changes nothing else: private network addresses (an office NAS) are always allowed, and
   * link-local and cloud-metadata ones never (apps/api/src/backups/destination-address.ts).
   */
  backupsAllowLocal: boolean;
  /**
   * RR_BACKUPS_PG_BIN_DIR: folder holding pg_dump and pg_restore, for development outside Docker.
   * Null when unset: the worker image's `/usr/lib/postgresql/<major>/bin` of the server's major,
   * or the closest newer one (apps/api/src/backups/dump.ts).
   */
  backupsPgBinDir: string | null;
  /**
   * RR_APP_VERSION: the release or commit the image was built from (install.sh passes `git
   * describe --always --dirty` to the build), for a backup's manifest. Null when unset: the root
   * package.json's version is used.
   */
  appVersion: string | null;
  /** RR_UPLOADS_PER_HOUR: how many files one person may upload in an hour (default 60). */
  uploadsPerPersonPerHour: number;
  /**
   * RR_UPLOADS_COMPANY_MAX_MB: the most the company's attachments may take on disk, in MB
   * (1024 × 1024 bytes; default 20480, 20 GB), as bytes here. 0: no limit.
   */
  uploadsCompanyMaxBytes: number;
};

function hasProtocol(value: string, protocols: readonly string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const required = { error: 'is required' };

/** A whole number from `min` up, given as digits. */
function wholeNumber(min: number) {
  return z
    .string()
    .refine((v) => /^\d+$/.test(v) && Number(v) >= min, `must be a whole number from ${min} up`)
    .transform(Number);
}

const PROXY_NETWORK_NAMES = ['loopback', 'linklocal', 'uniquelocal'];

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIpv6(value: string): boolean {
  return value.includes(':') && /^[0-9a-fA-F:.]+$/.test(value);
}

/**
 * One TRUST_PROXY entry: a network name, an address, or a network no wider than /8 (IPv4) or /7
 * (IPv6, the size of `uniquelocal`). Wider networks, up to `0.0.0.0/0`, would let any client on
 * the internet choose the address the API sees.
 */
function isTrustedProxyEntry(entry: string): boolean {
  if (PROXY_NETWORK_NAMES.includes(entry)) return true;
  const [address = '', prefix, ...extra] = entry.split('/');
  if (extra.length > 0) return false;
  if (prefix !== undefined && !/^\d{1,3}$/.test(prefix)) return false;
  const prefixLength = prefix === undefined ? undefined : Number(prefix);
  if (isIpv4(address))
    return prefixLength === undefined || (prefixLength >= 8 && prefixLength <= 32);
  if (isIpv6(address))
    return prefixLength === undefined || (prefixLength >= 7 && prefixLength <= 128);
  return false;
}

/** TRUST_PROXY as a list; `none` is the empty list. */
function trustedProxyList(value: string): string[] {
  if (value.trim() === 'none') return [];
  return value.split(',').map((entry) => entry.trim());
}

// Keys are the environment variable names. Messages never include the value (secrets end up in logs).
const envSchema = z.object({
  DATABASE_URL: z
    .string(required)
    .refine((v) => hasProtocol(v, ['postgres:', 'postgresql:']), 'must be a postgresql:// URL'),
  PUBLIC_URL: z
    .string(required)
    .refine((v) => hasProtocol(v, ['http:', 'https:']), 'must be an http:// or https:// URL'),
  PORT: z
    .string()
    .refine(
      (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535,
      'must be a whole number between 1 and 65535',
    )
    .transform(Number)
    .default(3000),
  COMPANY_TIMEZONE: z
    .string()
    .refine(isTimeZone, 'must be an IANA time zone, like America/Sao_Paulo')
    .default('America/Sao_Paulo'),
  NODE_ENV: z
    .enum(['development', 'test', 'production'], {
      error: 'must be development, test or production',
    })
    .default('development'),
  RR_FILES_DIR: z.string().default('.data/files'),
  RR_RUNRUNIT_DIR: z.string().default('.data/runrunit'),
  RR_LAG_LOG_DIR: z.string().optional(),
  RR_QUESTIONS_URL: z
    .string()
    .refine((v) => hasProtocol(v, ['http:', 'https:']), 'must be an http:// or https:// URL')
    .optional(),
  RR_RESTORE_URL: z
    .string()
    .refine((v) => hasProtocol(v, ['http:', 'https:']), 'must be an http:// or https:// URL')
    .optional(),
  RR_SECRETS_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hexadecimal characters (openssl rand -hex 32)')
    .optional(),
  RR_SECRETS_KEY_PREVIOUS: z
    .string()
    .transform((v) => v.split(',').map((key) => key.trim()))
    .refine(
      (keys) => keys.every((key) => /^[0-9a-fA-F]{64}$/.test(key)),
      'must be one or more keys of 64 hexadecimal characters, comma-separated',
    )
    .optional(),
  REPORT_READER_DATABASE_URL: z
    .string()
    .refine((v) => hasProtocol(v, ['postgres:', 'postgresql:']), 'must be a postgresql:// URL')
    .optional(),
  TRUST_PROXY: z
    .string()
    .default('loopback,uniquelocal')
    .transform(trustedProxyList)
    .refine(
      (entries) => entries.every(isTrustedProxyEntry),
      'must be none, or a comma-separated list of proxy addresses or networks (like ' +
        '172.18.0.0/16, at most /8 wide) or the names loopback, linklocal and uniquelocal',
    ),
  RR_SMTP_ALLOW_PRIVATE: z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default('false')
    .transform((v) => v === 'true'),
  RR_BACKUPS_DIR: z.string().default('.data/backups'),
  RR_BACKUPS_ALLOW_LOCAL: z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default('false')
    .transform((v) => v === 'true'),
  RR_BACKUPS_PG_BIN_DIR: z.string().optional(),
  RR_APP_VERSION: z.string().optional(),
  RR_UPLOADS_PER_HOUR: wholeNumber(1).default(60),
  RR_UPLOADS_COMPANY_MAX_MB: wholeNumber(0).default(20480),
});

type EnvName = keyof typeof envSchema.shape;
const envNames = Object.keys(envSchema.shape) as EnvName[];

/**
 * Whether PUBLIC_URL is https. Such an address is a real deployment whatever NODE_ENV says (a trial
 * `.env` reused on a server keeps `development`): the session cookie is then `Secure`, and nothing
 * is relaxed for local addresses. NODE_ENV alone never decides it.
 */
export function servesHttps(config: Pick<Config, 'publicUrl'>): boolean {
  return new URL(config.publicUrl).protocol === 'https:';
}

/**
 * Reads and validates the environment. An empty value counts as unset, and so does any variable
 * not listed here: SESSION_SECRET, which older versions required but never used (sessions are
 * random tokens stored as hashes, auth/sessions.ts), may stay in an old `.env`.
 * Throws one Error that lists every invalid variable, in the order above:
 *
 *     Invalid configuration:
 *       - DATABASE_URL: is required
 *       - PUBLIC_URL: must be an http:// or https:// URL
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const input: Partial<Record<EnvName, string>> = {};
  for (const name of envNames) {
    const value = env[name];
    if (value !== undefined && value !== '') input[name] = value;
  }

  const result = envSchema.safeParse(input);
  if (!result.success) {
    const problems = new Map<string, string[]>();
    for (const issue of result.error.issues) {
      const name = String(issue.path[0]);
      problems.set(name, [...(problems.get(name) ?? []), issue.message]);
    }
    const lines = envNames
      .filter((name) => problems.has(name))
      .map((name) => `  - ${name}: ${problems.get(name)!.join('; ')}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }

  const e = result.data;
  return {
    databaseUrl: e.DATABASE_URL,
    publicUrl: e.PUBLIC_URL,
    port: e.PORT,
    companyTimezone: e.COMPANY_TIMEZONE,
    nodeEnv: e.NODE_ENV,
    filesDir: e.RR_FILES_DIR,
    runrunitDir: e.RR_RUNRUNIT_DIR,
    lagLogDir: e.RR_LAG_LOG_DIR ?? null,
    questionsUrl: e.RR_QUESTIONS_URL ?? null,
    restoreUrl: e.RR_RESTORE_URL ?? null,
    secretsKey: e.RR_SECRETS_KEY ?? null,
    previousSecretsKeys: e.RR_SECRETS_KEY_PREVIOUS ?? [],
    reportReaderDatabaseUrl: e.REPORT_READER_DATABASE_URL ?? null,
    trustedProxies: e.TRUST_PROXY,
    smtpAllowPrivate: e.RR_SMTP_ALLOW_PRIVATE,
    backupsDir: e.RR_BACKUPS_DIR,
    backupsAllowLocal: e.RR_BACKUPS_ALLOW_LOCAL,
    backupsPgBinDir: e.RR_BACKUPS_PG_BIN_DIR ?? null,
    appVersion: e.RR_APP_VERSION ?? null,
    uploadsPerPersonPerHour: e.RR_UPLOADS_PER_HOUR,
    uploadsCompanyMaxBytes: e.RR_UPLOADS_COMPANY_MAX_MB * 1024 * 1024,
  };
}
