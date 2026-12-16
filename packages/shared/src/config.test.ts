import { loadConfig, servesHttps } from './config.js';

const validEnv = {
  DATABASE_URL: 'postgresql://rr:rr@localhost:5432/rr',
  PUBLIC_URL: 'http://localhost:5173',
  NODE_ENV: 'test',
};

function errorMessage(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('loadConfig did not throw');
}

test('parses a valid env', () => {
  const c = loadConfig(validEnv);
  expect(c.port).toBe(3000);
  expect(c.companyTimezone).toBe('America/Sao_Paulo');
  expect(c).toEqual({
    databaseUrl: 'postgresql://rr:rr@localhost:5432/rr',
    publicUrl: 'http://localhost:5173',
    port: 3000,
    companyTimezone: 'America/Sao_Paulo',
    nodeEnv: 'test',
    filesDir: '.data/files',
    runrunitDir: '.data/runrunit',
    lagLogDir: null,
    questionsUrl: null,
    restoreUrl: null,
    secretsKey: null,
    previousSecretsKeys: [],
    reportReaderDatabaseUrl: null,
    trustedProxies: ['loopback', 'uniquelocal'],
    smtpAllowPrivate: false,
    backupsDir: '.data/backups',
    backupsAllowLocal: false,
    backupsPgBinDir: null,
    appVersion: null,
    uploadsPerPersonPerHour: 60,
    uploadsCompanyMaxBytes: 20480 * 1024 * 1024,
  });
});

test('the SMTP gateway may be private and the upload limits change only when set', () => {
  const c = loadConfig({
    ...validEnv,
    RR_SMTP_ALLOW_PRIVATE: 'true',
    RR_UPLOADS_PER_HOUR: '10',
    RR_UPLOADS_COMPANY_MAX_MB: '0',
  });

  expect(c).toMatchObject({
    smtpAllowPrivate: true,
    uploadsPerPersonPerHour: 10,
    uploadsCompanyMaxBytes: 0,
  });
  expect(() => loadConfig({ ...validEnv, RR_UPLOADS_PER_HOUR: '0' })).toThrow(
    /RR_UPLOADS_PER_HOUR/,
  );
  expect(() => loadConfig({ ...validEnv, RR_SMTP_ALLOW_PRIVATE: 'yes' })).toThrow(
    /RR_SMTP_ALLOW_PRIVATE/,
  );
});

test('TRUST_PROXY names the proxies whose X-Forwarded-For is believed; private networks by default', () => {
  expect(loadConfig(validEnv).trustedProxies).toEqual(['loopback', 'uniquelocal']);
  expect(
    loadConfig({ ...validEnv, TRUST_PROXY: ' 172.18.0.0/16 , 10.1.2.3,fd00::/8 ' }).trustedProxies,
  ).toEqual(['172.18.0.0/16', '10.1.2.3', 'fd00::/8']);
  expect(loadConfig({ ...validEnv, TRUST_PROXY: 'loopback' }).trustedProxies).toEqual(['loopback']);
});

test('TRUST_PROXY=none trusts no proxy: the address of the connection is the client', () => {
  expect(loadConfig({ ...validEnv, TRUST_PROXY: 'none' }).trustedProxies).toEqual([]);
});

test.each(['true', '*', 'all', '0.0.0.0/0,10.0.0.0/8', '::/0', 'proxy.example.com', '10.0.0.0/8,'])(
  'TRUST_PROXY=%s is refused: it would trust any client or names no address',
  (value) => {
    expect(errorMessage({ ...validEnv, TRUST_PROXY: value })).toMatch(/- TRUST_PROXY: /);
  },
);

test('REPORT_READER_DATABASE_URL is how custom reports log in, optional', () => {
  const url = 'postgresql://rr_report_reader:pw@localhost:5432/rr';
  expect(loadConfig({ ...validEnv, REPORT_READER_DATABASE_URL: url }).reportReaderDatabaseUrl).toBe(
    url,
  );
  expect(loadConfig({ ...validEnv, REPORT_READER_DATABASE_URL: '' }).reportReaderDatabaseUrl).toBe(
    null,
  );
});

test('a REPORT_READER_DATABASE_URL that is no PostgreSQL URL is refused without its value', () => {
  const message = errorMessage({
    ...validEnv,
    REPORT_READER_DATABASE_URL: 'mysql://reader:pw@x/rr',
  });

  expect(message).toContain('REPORT_READER_DATABASE_URL: must be a postgresql:// URL');
  expect(message).not.toContain('reader:pw');
});

test('RR_SECRETS_KEY is 64 hex characters (32 bytes), and optional', () => {
  const key = 'ab'.repeat(32);
  expect(loadConfig({ ...validEnv, RR_SECRETS_KEY: key }).secretsKey).toBe(key);
  expect(loadConfig({ ...validEnv, RR_SECRETS_KEY: '' }).secretsKey).toBeNull();
});

// Regression (2026-12-07): docker-compose.yml passes `${RR_SECRETS_KEY:-}`, an empty value, when
// .env leaves the key out. The owner decided the key is optional (only e-mail, bot and API
// credentials and webhooks need it), so an empty value must load as "not set", not fail the
// 64-hex rule and stop the API and the worker from starting.
test('an empty RR_SECRETS_KEY, as Compose passes for an unset key, loads as not set', () => {
  const config = loadConfig({ ...validEnv, NODE_ENV: 'production', RR_SECRETS_KEY: '' });

  expect(config.secretsKey).toBeNull();
});

test('a malformed RR_SECRETS_KEY is refused without showing its value', () => {
  const message = errorMessage({ ...validEnv, RR_SECRETS_KEY: 'too-short-secret' });

  expect(message).toContain('RR_SECRETS_KEY: must be 64 hexadecimal characters');
  expect(message).not.toContain('too-short-secret');
});

test('RR_FILES_DIR is where attachments are kept, .data/files when unset', () => {
  expect(loadConfig({ ...validEnv, RR_FILES_DIR: '/var/lib/rr/files' }).filesDir).toBe(
    '/var/lib/rr/files',
  );
  expect(loadConfig({ ...validEnv, RR_FILES_DIR: 'relative/files' }).filesDir).toBe(
    'relative/files',
  );
  expect(loadConfig({ ...validEnv, RR_FILES_DIR: '' }).filesDir).toBe('.data/files');
});

test('RR_LAG_LOG_DIR turns the lag log on; empty counts as unset', () => {
  expect(loadConfig({ ...validEnv, RR_LAG_LOG_DIR: '/var/lib/rr/lag-log' }).lagLogDir).toBe(
    '/var/lib/rr/lag-log',
  );
  expect(loadConfig({ ...validEnv, RR_LAG_LOG_DIR: '' }).lagLogDir).toBeNull();
});

test('RR_RUNRUNIT_DIR is where the Runrun.it import keeps its answers, .data/runrunit when unset', () => {
  expect(loadConfig({ ...validEnv, RR_RUNRUNIT_DIR: '/var/lib/rr/runrunit' }).runrunitDir).toBe(
    '/var/lib/rr/runrunit',
  );
  expect(loadConfig({ ...validEnv, RR_RUNRUNIT_DIR: '' }).runrunitDir).toBe('.data/runrunit');
});

test('reads PORT and COMPANY_TIMEZONE when set', () => {
  const c = loadConfig({ ...validEnv, PORT: '8080', COMPANY_TIMEZONE: 'America/Manaus' });
  expect(c.port).toBe(8080);
  expect(c.companyTimezone).toBe('America/Manaus');
});

test('NODE_ENV defaults to development', () => {
  expect(loadConfig({ ...validEnv, NODE_ENV: undefined }).nodeEnv).toBe('development');
});

test('an empty value counts as unset', () => {
  const c = loadConfig({ ...validEnv, PORT: '', COMPANY_TIMEZONE: '' });
  expect(c.port).toBe(3000);
  expect(c.companyTimezone).toBe('America/Sao_Paulo');
  expect(errorMessage({ ...validEnv, DATABASE_URL: '' })).toMatch(/DATABASE_URL: is required/);
});

test('reads process.env when called without arguments', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, validEnv, { PORT: '4123' });
    expect(loadConfig().port).toBe(4123);
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test('SESSION_SECRET is no longer needed, and an older .env that still sets it keeps working', () => {
  // Sessions are random tokens stored as SHA-256 hashes: nothing is signed with a secret.
  expect(() => loadConfig(validEnv)).not.toThrow();
  const withOldSecret = loadConfig({ ...validEnv, SESSION_SECRET: 'short' });
  expect(withOldSecret).toEqual(loadConfig(validEnv));
  expect(JSON.stringify(withOldSecret)).not.toContain('short');
});

test('never prints a value in the error', () => {
  const message = errorMessage({
    ...validEnv,
    RR_SECRETS_KEY: 'hunter2-secret',
    DATABASE_URL: 'mysql://rr:dbpassword@localhost/rr',
  });
  expect(message).toMatch(/RR_SECRETS_KEY/);
  expect(message).toMatch(/DATABASE_URL/);
  expect(message).not.toMatch(/hunter2-secret/);
  expect(message).not.toMatch(/dbpassword/);
});

test('lists every invalid variable in one error', () => {
  const message = errorMessage({ ...validEnv, DATABASE_URL: undefined, PUBLIC_URL: undefined });
  expect(message).toMatch(/DATABASE_URL/);
  expect(message).toMatch(/PUBLIC_URL/);
  expect(message).not.toMatch(/NODE_ENV/);
});

test('an https PUBLIC_URL is a real deployment whatever NODE_ENV says', () => {
  for (const NODE_ENV of ['development', 'test', 'production']) {
    expect(
      servesHttps(loadConfig({ ...validEnv, NODE_ENV, PUBLIC_URL: 'https://tarefas.example' })),
    ).toBe(true);
  }
  expect(servesHttps(loadConfig({ ...validEnv, NODE_ENV: 'development' }))).toBe(false);
});

test.each([
  ['DATABASE_URL', 'mysql://rr:rr@localhost:3306/rr'],
  ['DATABASE_URL', 'not a url'],
  ['PUBLIC_URL', 'localhost:5173'],
  ['PUBLIC_URL', 'ftp://example.com'],
  ['PORT', 'abc'],
  ['PORT', '0'],
  ['PORT', '70000'],
  ['PORT', '3000.5'],
  ['COMPANY_TIMEZONE', 'Mars/Olympus_Mons'],
  ['NODE_ENV', 'staging'],
])('rejects %s=%s naming the variable', (name, value) => {
  expect(errorMessage({ ...validEnv, [name]: value })).toMatch(new RegExp(`- ${name}: `));
});

test('RR_BACKUPS_DIR is where backups are kept, .data/backups when unset or empty', () => {
  expect(loadConfig(validEnv).backupsDir).toBe('.data/backups');
  expect(loadConfig({ ...validEnv, RR_BACKUPS_DIR: '/var/lib/rr/backups' }).backupsDir).toBe(
    '/var/lib/rr/backups',
  );
  expect(loadConfig({ ...validEnv, RR_BACKUPS_DIR: '' }).backupsDir).toBe('.data/backups');
});

test('backups refuse local destinations unless RR_BACKUPS_ALLOW_LOCAL is true', () => {
  expect(loadConfig(validEnv).backupsAllowLocal).toBe(false);
  expect(loadConfig({ ...validEnv, RR_BACKUPS_ALLOW_LOCAL: 'true' }).backupsAllowLocal).toBe(true);
  expect(loadConfig({ ...validEnv, RR_BACKUPS_ALLOW_LOCAL: 'false' }).backupsAllowLocal).toBe(
    false,
  );
  expect(() => loadConfig({ ...validEnv, RR_BACKUPS_ALLOW_LOCAL: 'yes' })).toThrow(
    /RR_BACKUPS_ALLOW_LOCAL/,
  );
});

test('RR_BACKUPS_PG_BIN_DIR points at pg_dump and pg_restore; null when unset or empty', () => {
  expect(loadConfig(validEnv).backupsPgBinDir).toBeNull();
  expect(loadConfig({ ...validEnv, RR_BACKUPS_PG_BIN_DIR: '' }).backupsPgBinDir).toBeNull();
  expect(
    loadConfig({ ...validEnv, RR_BACKUPS_PG_BIN_DIR: '/usr/lib/postgresql/17/bin' })
      .backupsPgBinDir,
  ).toBe('/usr/lib/postgresql/17/bin');
});

test('RR_APP_VERSION is the release or commit the image was built from; null when unset or empty', () => {
  expect(loadConfig(validEnv).appVersion).toBeNull();
  expect(loadConfig({ ...validEnv, RR_APP_VERSION: '' }).appVersion).toBeNull();
  expect(loadConfig({ ...validEnv, RR_APP_VERSION: 'e126227-dirty' }).appVersion).toBe(
    'e126227-dirty',
  );
});
