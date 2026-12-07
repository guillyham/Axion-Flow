// An API token does only what its scopes name: `read:all` reads (GET, HEAD), `write:all` creates,
// changes and deletes. Whatever its scopes, no token manages tokens or creates bot credentials:
// only a person signed in through the browser does. A browser session is not limited by scopes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;
let memberCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
  memberCookie = await loginAs(t.app, member);
});

afterAll(async () => {
  await t.close();
});

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Creates a token from a browser session and returns its id and plain value. */
async function tokenFor(
  cookie: string,
  body: { kind: 'personal' | 'service'; scopes?: string[] },
): Promise<{ id: string; token: string }> {
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/v1/api-tokens',
    headers: { cookie },
    payload: { name: 'Token de teste', ...body },
  });
  expect(res.statusCode).toBe(201);
  return res.json();
}

function createClient(headers: Record<string, string>, name: string) {
  return t.app.inject({ method: 'POST', url: '/api/v1/clients', headers, payload: { name } });
}

function listClients(headers: Record<string, string>) {
  return t.app.inject({ method: 'GET', url: '/api/v1/clients', headers });
}

describe('API token scopes', () => {
  it('a personal API token created with only read:all cannot write', async () => {
    const { token } = await tokenFor(adminCookie, { kind: 'personal', scopes: ['read:all'] });

    const write = await createClient(bearer(token), 'Cliente criado por token de leitura');

    expect(write.statusCode).toBe(403);
    expect(write.json().error).toMatchObject({
      code: 'token_scope_missing',
      details: { scope: 'write:all' },
    });
    expect((await listClients({ cookie: adminCookie })).body).not.toContain(
      'Cliente criado por token de leitura',
    );
  });

  it('a read:all token still reads what its owner sees', async () => {
    const { token } = await tokenFor(memberCookie, { kind: 'personal', scopes: ['read:all'] });

    expect((await listClients(bearer(token))).statusCode).toBe(200);
    const me = await t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: bearer(token),
    });
    expect(me.json()).toMatchObject({ id: member.id });
  });

  it('a token with read:all and write:all reads and writes', async () => {
    const { token } = await tokenFor(adminCookie, {
      kind: 'personal',
      scopes: ['read:all', 'write:all'],
    });

    expect((await createClient(bearer(token), 'Cliente pelo script')).statusCode).toBe(201);
    expect((await listClients(bearer(token))).body).toContain('Cliente pelo script');
  });

  it('a personal token made without naming scopes gets both and writes', async () => {
    const { token } = await tokenFor(adminCookie, { kind: 'personal' });

    expect((await createClient(bearer(token), 'Cliente do token padrão')).statusCode).toBe(201);
  });

  it('a token with only write:all writes but does not read', async () => {
    const { token } = await tokenFor(adminCookie, { kind: 'personal', scopes: ['write:all'] });

    expect((await createClient(bearer(token), 'Cliente só escrita')).statusCode).toBe(201);
    const read = await listClients(bearer(token));
    expect(read.statusCode).toBe(403);
    expect(read.json().error).toMatchObject({
      code: 'token_scope_missing',
      details: { scope: 'read:all' },
    });
  });

  it('a service token with only read:all cannot write', async () => {
    const { token } = await tokenFor(adminCookie, { kind: 'service', scopes: ['read:all'] });

    expect((await listClients(bearer(token))).statusCode).toBe(200);
    const write = await createClient(bearer(token), 'Cliente do serviço de leitura');
    expect(write.statusCode).toBe(403);
    expect(write.json().error.code).toBe('token_scope_missing');
  });

  it('a personal token needs at least one scope', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/api-tokens',
      headers: { cookie: memberCookie },
      payload: { kind: 'personal', name: 'Sem escopo', scopes: [] },
    });

    expect(res.statusCode).toBe(400);
  });

  it('a browser session is not limited by token scopes', async () => {
    expect((await createClient({ cookie: adminCookie }, 'Cliente pela sessão')).statusCode).toBe(
      201,
    );
  });
});

describe('managing tokens needs a browser session', () => {
  it('no token creates, lists or revokes tokens, whatever its scopes', async () => {
    const full = await tokenFor(adminCookie, {
      kind: 'personal',
      scopes: ['read:all', 'write:all'],
    });
    const service = await tokenFor(adminCookie, {
      kind: 'service',
      scopes: ['read:all', 'write:all'],
    });

    for (const token of [full.token, service.token]) {
      const attempts = [
        { method: 'GET', url: '/api/v1/api-tokens' },
        {
          method: 'POST',
          url: '/api/v1/api-tokens',
          payload: { kind: 'personal', name: 'Token filho', scopes: ['read:all', 'write:all'] },
        },
        { method: 'DELETE', url: `/api/v1/api-tokens/${full.id}` },
      ] as const;
      for (const attempt of attempts) {
        const res = await t.app.inject({ ...attempt, headers: bearer(token) });
        expect(res.statusCode, `${attempt.method} ${attempt.url}`).toBe(403);
        expect(res.json().error.code).toBe('session_required');
      }
    }

    // The token that was asked to revoke itself still works: only the browser can revoke it.
    expect((await listClients(bearer(full.token))).statusCode).toBe(200);
  });

  it("a person's App-Key / User-Token pair does not manage tokens either", async () => {
    const pairReply = await t.app.inject({
      method: 'POST',
      url: '/api/v1/me/api-credentials',
      headers: { cookie: memberCookie },
      payload: {},
    });
    const pair = pairReply.json();
    const headers = { 'app-key': pair.appKey, 'user-token': pair.userToken };

    const list = await t.app.inject({ method: 'GET', url: '/api/v1/api-tokens', headers });
    expect(list.statusCode).toBe(403);
    const mint = await t.app.inject({
      method: 'POST',
      url: '/api/v1/api-tokens',
      headers,
      payload: { kind: 'personal', name: 'Pelo par' },
    });
    expect(mint.statusCode).toBe(403);
    expect(mint.json().error.code).toBe('session_required');
  });

  it('no token creates a bot, whose credentials would outlive the token', async () => {
    const { token } = await tokenFor(adminCookie, {
      kind: 'personal',
      scopes: ['read:all', 'write:all'],
    });

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/v1/integrations/bots',
      headers: bearer(token),
      payload: { name: 'Robô pelo token' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('session_required');
  });

  it('a signed-in person still creates, lists and revokes their tokens', async () => {
    const { id } = await tokenFor(memberCookie, { kind: 'personal', scopes: ['read:all'] });

    const list = await t.app.inject({
      method: 'GET',
      url: '/api/v1/api-tokens',
      headers: { cookie: memberCookie },
    });
    expect(list.json().items.map((item: { id: string }) => item.id)).toContain(id);
    const revoke = await t.app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${id}`,
      headers: { cookie: memberCookie },
    });
    expect(revoke.statusCode).toBe(204);
  });
});
