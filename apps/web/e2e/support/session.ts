// Helpers the task screen specs share: log in through the form, read the API as the logged-in
// person, find the seeded people and task types.
import { expect, type Page } from '@playwright/test';
import type { E2eSeed } from './api-server.js';

export const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;

export type Person = { id: string; username: string; name: string };

export async function logIn(page: Page, user: E2eSeed['userA']): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
}

export async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.ok(), `GET ${path}`).toBe(true);
  return (await res.json()) as T;
}

export async function postJson<T>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(path, { data });
  expect(res.ok(), `POST ${path} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/**
 * Creates a task through `POST /api/v1/tasks`, in the seed's project unless `body` names another:
 * every task belongs to a project (docs/features.md "Projeto obrigatório").
 */
export async function postTask<T>(page: Page, body: Record<string, unknown>): Promise<T> {
  return postJson<T>(page, '/api/v1/tasks', { projectId: seed.project.id, ...body });
}

/** Ana (userA, admin) and Márcio (userB, member), as the API lists them. */
export async function people(page: Page): Promise<{ ana: Person; marcio: Person }> {
  const { items } = await getJson<{ items: Person[] }>(page, '/api/v1/users?limit=100');
  const find = (username: string) => items.find((person) => person.username === username)!;
  return { ana: find(seed.userA.username), marcio: find(seed.userB.username) };
}

export async function typeId(page: Page, name: string): Promise<string> {
  const { items } = await getJson<{ items: { id: string; name: string }[] }>(
    page,
    '/api/v1/task-types',
  );
  return items.find((type) => type.name === name)!.id;
}
