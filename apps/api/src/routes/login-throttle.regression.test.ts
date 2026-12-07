// Regression (2026-12-07): failed logins slow down. After a few wrong passwords for one username,
// or many from one client address, the login answers 429 with Retry-After until the pause ends,
// without checking the password. A successful login clears the username's count. The client
// address comes from X-Forwarded-For only when the request arrives through a trusted proxy
// (TRUST_PROXY; the test app trusts loopback, as the default does).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestUser,
  seedCompany,
  TEST_PASSWORD,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
});
afterAll(async () => t.close());

// Every test starts from a quiet hour, so the counts of the previous test are forgotten.
beforeEach(() => t.clock.advance(24 * 60 * 60 * 1000));

let addressCounter = 0;
/** A client address that no other test uses (documentation range 203.0.113.0/24). */
function freshClientAddress(): string {
  addressCounter += 1;
  return `203.0.113.${addressCounter}`;
}

async function login(
  username: string,
  password: string,
  options: { clientAddress?: string; remoteAddress?: string } = {},
) {
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username, password },
    ...(options.remoteAddress === undefined ? {} : { remoteAddress: options.remoteAddress }),
    headers:
      options.clientAddress === undefined ? {} : { 'x-forwarded-for': options.clientAddress },
  });
}

async function newPerson(): Promise<TestUser> {
  return createTestUser(t.db, admin);
}

describe('failed logins slow down', () => {
  test('many wrong passwords in a row for one username are throttled', async () => {
    const person = await newPerson();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      const res = await login(person.username, `palpite-errado-${attempt}`, {
        clientAddress: freshClientAddress(),
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toContain(429);
  });

  test('the first few wrong passwords still answer 401', async () => {
    const person = await newPerson();
    const clientAddress = freshClientAddress();
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await login(person.username, 'senha-errada', { clientAddress });
      expect(res.statusCode).toBe(401);
    }
  });

  test('a throttled login says when to try again, and the right password waits too', async () => {
    const person = await newPerson();
    const clientAddress = freshClientAddress();
    for (let attempt = 0; attempt < 5; attempt++) {
      await login(person.username, 'senha-errada', { clientAddress });
    }

    const throttled = await login(person.username, TEST_PASSWORD, { clientAddress });

    expect(throttled.statusCode).toBe(429);
    expect(throttled.json().error.code).toBe('rate_limited');
    const retryAfter = Number(throttled.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(throttled.json().error.details).toEqual({ retryAfterSeconds: retryAfter });
  });

  test('after the pause the right password logs in again', async () => {
    const person = await newPerson();
    const clientAddress = freshClientAddress();
    for (let attempt = 0; attempt < 6; attempt++) {
      await login(person.username, 'senha-errada', { clientAddress });
    }
    const throttled = await login(person.username, TEST_PASSWORD, { clientAddress });
    expect(throttled.statusCode).toBe(429);

    t.clock.advance(Number(throttled.headers['retry-after']) * 1000);

    expect((await login(person.username, TEST_PASSWORD, { clientAddress })).statusCode).toBe(204);
  });

  test('the pause grows with each further wrong password', async () => {
    const person = await newPerson();
    const clientAddress = freshClientAddress();
    const pauses: number[] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      // Five free tries, then each wrong password after a pause starts a longer pause.
      const tries = attempt === 0 ? 5 : 1;
      for (let i = 0; i < tries; i++) {
        expect((await login(person.username, 'senha-errada', { clientAddress })).statusCode).toBe(
          401,
        );
      }
      const throttled = await login(person.username, 'senha-errada', { clientAddress });
      expect(throttled.statusCode).toBe(429);
      const pause = Number(throttled.headers['retry-after']);
      pauses.push(pause);
      t.clock.advance(pause * 1000);
    }
    expect(pauses[1]).toBeGreaterThan(pauses[0]!);
    expect(pauses[2]).toBeGreaterThan(pauses[1]!);
    expect(pauses[3]).toBeGreaterThan(pauses[2]!);
  });

  test('a successful login clears the count of wrong passwords for that username', async () => {
    const person = await newPerson();
    const clientAddress = freshClientAddress();
    for (let attempt = 0; attempt < 4; attempt++) {
      await login(person.username, 'senha-errada', { clientAddress });
    }
    expect((await login(person.username, TEST_PASSWORD, { clientAddress })).statusCode).toBe(204);

    // Four more mistakes after the success: still under the limit, because the count restarted.
    for (let attempt = 0; attempt < 4; attempt++) {
      expect((await login(person.username, 'senha-errada', { clientAddress })).statusCode).toBe(
        401,
      );
    }
    expect((await login(person.username, TEST_PASSWORD, { clientAddress })).statusCode).toBe(204);
  });

  test('wrong passwords for one person do not slow down another person', async () => {
    const locked = await newPerson();
    const other = await newPerson();
    const clientAddress = freshClientAddress();
    for (let attempt = 0; attempt < 6; attempt++) {
      await login(locked.username, 'senha-errada', { clientAddress });
    }
    expect((await login(locked.username, TEST_PASSWORD, { clientAddress })).statusCode).toBe(429);

    expect((await login(other.username, TEST_PASSWORD, { clientAddress })).statusCode).toBe(204);
  });

  test('unknown usernames are throttled the same way as real ones', async () => {
    const clientAddress = freshClientAddress();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      statuses.push((await login('ninguem-tem-este-nome', 'senha', { clientAddress })).statusCode);
    }
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('failed logins from one client address slow down', () => {
  test('many wrong passwords from one address across many usernames are throttled', async () => {
    const clientAddress = freshClientAddress();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 40; attempt++) {
      // A different username each time, so only the address can be what slows them down.
      const res = await login(`pessoa-inexistente-${attempt}`, 'senha-errada', { clientAddress });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);

    // A person logging in from another address is not affected.
    const person = await newPerson();
    const elsewhere = await login(person.username, TEST_PASSWORD, {
      clientAddress: freshClientAddress(),
    });
    expect(elsewhere.statusCode).toBe(204);
  });

  test('X-Forwarded-For from a client that is not a trusted proxy is ignored', async () => {
    // A client on the internet that sends a new X-Forwarded-For each time is still one address.
    const remoteAddress = '198.51.100.7';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 40; attempt++) {
      const res = await login(`pessoa-inexistente-${attempt}`, 'senha-errada', {
        remoteAddress,
        clientAddress: freshClientAddress(),
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
