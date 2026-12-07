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
   * Key that encrypts secrets stored in the database (the company's SMTP password), 32 bytes as
   * 64 hex characters; null when unset, and then nothing secret can be saved (the API says so).
   */
  secretsKey: string | null;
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
  RR_SECRETS_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hexadecimal characters (openssl rand -hex 32)')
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
    secretsKey: e.RR_SECRETS_KEY ?? null,
    reportReaderDatabaseUrl: e.REPORT_READER_DATABASE_URL ?? null,
    trustedProxies: e.TRUST_PROXY,
  };
}
