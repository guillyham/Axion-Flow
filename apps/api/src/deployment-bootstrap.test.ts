// A local trial can sign in after two startup commands; production and populated databases are untouched.
import { companies, events, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { parseTrialBootstrap, bootstrapEmptyTrial } from './deployment-bootstrap.js';
import { buildTestApp, loginAs } from './test/helpers.js';
let db: Db;
let drop: () => Promise<void>;
beforeEach(async () => ({ db, drop } = await createTestDb()));
afterEach(async () => drop());
const input = {
  company: 'Demonstração',
  username: 'trial-admin',
  name: 'Administrador',
  password: 'synthetic-trial-password',
  timezone: 'America/Sao_Paulo',
};
test('trial bootstrapping is disabled by default and rejects production or a non-trial database host', () => {
  expect(parseTrialBootstrap({})).toBeNull();
  expect(() =>
    parseTrialBootstrap({
      RR_TRIAL_BOOTSTRAP: 'true',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres/rr',
    }),
  ).toThrow();
  expect(() =>
    parseTrialBootstrap({
      RR_TRIAL_BOOTSTRAP: 'true',
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://localhost:5437/rr',
    }),
  ).toThrow();
});

test('the explicit local trial requires a generated password and returns the fixed account', () => {
  const env = {
    RR_TRIAL_BOOTSTRAP: 'true',
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://postgres/rr',
  };
  expect(() => parseTrialBootstrap(env)).toThrow('password');
  expect(parseTrialBootstrap({ ...env, RR_TRIAL_ADMIN_PASSWORD: input.password })).toEqual(input);
});
test('an empty trial gets an audited administrator who can sign in, without exposing the password', async () => {
  expect(await bootstrapEmptyTrial(db, input)).toBe(true);
  const app = await buildTestApp({ db });
  try {
    await expect(loginAs(app.app, input)).resolves.toMatch(/^rr_session=/);
  } finally {
    await app.close();
  }
  const history = await db.select().from(events);
  expect(history.some((event) => event.type === 'user.created')).toBe(true);
  expect(JSON.stringify(history).includes(input.password)).toBe(false);
});
test('a later start never adds another company or changes an existing administrator', async () => {
  await bootstrapEmptyTrial(db, input);
  const before = await db.select().from(events);
  expect(await bootstrapEmptyTrial(db, { ...input, username: 'second-admin' })).toBe(false);
  expect(await db.select().from(companies)).toHaveLength(1);
  expect(await db.select().from(users)).toHaveLength(1);
  expect(await db.select().from(events)).toHaveLength(before.length);
});
