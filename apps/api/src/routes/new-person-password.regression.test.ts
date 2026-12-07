// Adicionar usuário in Configurações › Usuários (owner decision 2026-12-07): a new person always
// gets an initial password, and since the administrator who typed it knows it, the person chooses
// their own at their first sign-in, as after Redefinir senha. People made by the system (the first
// administrator of seed-admin) keep the password they were given.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let adminCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  adminCookie = await loginAs(t.app, admin);
});

afterAll(async () => {
  await t.close();
});

function addPerson(payload: object) {
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/users',
    headers: { cookie: adminCookie },
    payload,
  });
}

test('a new person without an initial password is refused', async () => {
  const res = await addPerson({ username: 'sem.senha', name: 'Sem Senha', role: 'member' });

  expect(res.statusCode).toBe(400);
});

test('an initial password shorter than eight characters is refused', async () => {
  const res = await addPerson({
    username: 'senha.curta',
    name: 'Senha Curta',
    role: 'member',
    password: '1234567',
  });

  expect(res.statusCode).toBe(400);
});

test('a new person signs in with the initial password and must then choose their own', async () => {
  const person = { username: 'nova.pessoa', password: 'senha-inicial-123' };
  const created = await addPerson({ ...person, name: 'Nova Pessoa', role: 'member' });
  expect(created.statusCode).toBe(201);

  const cookie = await loginAs(t.app, person);
  const me = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
  const boards = await t.app.inject({ method: 'GET', url: '/api/v1/boards', headers: { cookie } });

  expect(me.json().mustChangePassword).toBe(true);
  expect(boards.statusCode).toBe(403);
  expect(boards.json().error.code).toBe('password_change_required');
});
