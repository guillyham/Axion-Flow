// A browser session changes data only from the app's own pages: a request that changes something
// with the session cookie and an `Origin` that is not the app's is refused, whichever site it came
// from (another subdomain of the same company included). Requests without an `Origin` (not from a
// browser), and requests with an API token or a profile pair, are not affected. Also: the session
// cookie is `Secure` whenever PUBLIC_URL is https, whatever NODE_ENV says.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  testConfig,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { SESSION_COOKIE, sessionCookieOptions } from './sessions.js';

const OUR_ORIGIN = new URL(testConfig.publicUrl).origin;
const SIBLING_SITE = 'https://outro.empresa.example';

let t: TestApp;
let admin: TestUser;
let cookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  cookie = await loginAs(t.app, admin);
});

afterAll(async () => {
  await t.close();
});

function changeTheme(headers: Record<string, string>) {
  return t.app.inject({
    method: 'PATCH',
    url: '/api/v1/me/preferences',
    headers,
    payload: { theme: 'light' },
  });
}

describe('a request that changes data with the session cookie', () => {
  it('is refused when it comes from another site', async () => {
    const res = await changeTheme({ cookie, origin: SIBLING_SITE });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('cross_origin_request');
  });

  it('is refused from an opaque origin', async () => {
    const res = await changeTheme({ cookie, origin: 'null' });
    expect(res.statusCode).toBe(403);
  });

  it("is accepted from the app's own pages", async () => {
    const res = await changeTheme({ cookie, origin: OUR_ORIGIN });
    expect(res.statusCode, res.body).toBe(200);
  });

  it('is accepted without an Origin, as clients that are not browsers send it', async () => {
    const res = await changeTheme({ cookie });
    expect(res.statusCode, res.body).toBe(200);
  });

  it('refuses a bodyless action from another site, which no content type check stops', async () => {
    const logout = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie, origin: SIBLING_SITE },
    });
    expect(logout.statusCode).toBe(403);
    const me = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
  });

  it('reads are not affected', async () => {
    const me = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie, origin: SIBLING_SITE },
    });
    expect(me.statusCode).toBe(200);
  });
});

describe('logging in', () => {
  it('is refused from another site', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: SIBLING_SITE },
      payload: { username: admin.username, password: admin.password },
    });
    expect(res.statusCode).toBe(403);
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });
});

describe('API tokens', () => {
  it('are not affected by the Origin', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/v1/api-tokens',
      headers: { cookie },
      payload: { kind: 'personal', name: 'Integração', scopes: ['read:all', 'write:all'] },
    });
    expect(created.statusCode, created.body).toBe(201);

    const res = await changeTheme({
      authorization: `Bearer ${created.json().token}`,
      origin: SIBLING_SITE,
    });

    expect(res.statusCode, res.body).toBe(200);
  });
});

describe('the session cookie', () => {
  it('is Secure when PUBLIC_URL is https, even outside production', () => {
    for (const nodeEnv of ['development', 'test', 'production'] as const) {
      const options = sessionCookieOptions({
        ...testConfig,
        nodeEnv,
        publicUrl: 'https://tarefas.empresa.example',
      });
      expect(options.secure, nodeEnv).toBe(true);
    }
  });

  it('is Secure in production whatever PUBLIC_URL says', () => {
    const options = sessionCookieOptions({ ...testConfig, nodeEnv: 'production' });
    expect(options.secure).toBe(true);
  });

  it('is not Secure on a plain-http development address, where the browser would drop it', () => {
    const options = sessionCookieOptions({ ...testConfig, nodeEnv: 'development' });
    expect(options.secure).toBe(false);
  });

  it('is set Secure by a login on an https address outside production', async () => {
    const https = await buildTestApp({
      nodeEnv: 'development',
      publicUrl: 'https://tarefas.empresa.example',
      db: t.db,
    });
    try {
      const res = await https.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: admin.username, password: admin.password },
      });
      expect(res.statusCode).toBe(204);
      expect(res.cookies.find((c) => c.name === SESSION_COOKIE)?.secure).toBe(true);
    } finally {
      await https.close();
    }
  });
});
