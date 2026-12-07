// @vitest-environment happy-dom
// The login screen's error messages, including the pause after many failed logins (429).
// Requests are mocked; nothing reaches the network.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../api.js';
import '../i18n/index.js';
import { LoginScreen } from './login.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: { login: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

/** Shows the login screen, submits it with the server answering `error`, and returns the alert. */
async function submitWithServerError(error: ApiError): Promise<string | null | undefined> {
  vi.mocked(api.login).mockRejectedValue(error);
  const client = new QueryClient();
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoginScreen />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });
  return container.querySelector('[role="alert"]')?.textContent;
}

test('a wrong username or password says so', async () => {
  const alert = await submitWithServerError(
    new ApiError(401, 'unauthenticated', 'Invalid username or password'),
  );
  expect(alert).toBe('Usuário ou senha inválidos.');
});

test('after many failed logins, the screen says how many minutes to wait', async () => {
  const alert = await submitWithServerError(
    new ApiError(429, 'rate_limited', 'Too many login attempts', { retryAfterSeconds: 240 }),
  );
  expect(alert).toBe('Muitas tentativas sem sucesso. Tente de novo em 4 minutos.');
});

test('a wait of part of a minute rounds up to one minute', async () => {
  const alert = await submitWithServerError(
    new ApiError(429, 'rate_limited', 'Too many login attempts', { retryAfterSeconds: 61 }),
  );
  expect(alert).toBe('Muitas tentativas sem sucesso. Tente de novo em 2 minutos.');

  const almostOne = await submitWithServerError(
    new ApiError(429, 'rate_limited', 'Too many login attempts', { retryAfterSeconds: 60 }),
  );
  expect(almostOne).toBe('Muitas tentativas sem sucesso. Tente de novo em 1 minuto.');
});

test('a wait under a minute asks for a few seconds', async () => {
  const alert = await submitWithServerError(
    new ApiError(429, 'rate_limited', 'Too many login attempts', { retryAfterSeconds: 30 }),
  );
  expect(alert).toBe('Muitas tentativas de entrar agora. Aguarde alguns segundos e tente de novo.');
});

test('a 429 without a wait still asks to wait a little', async () => {
  const alert = await submitWithServerError(
    new ApiError(429, 'rate_limited', 'Too many login attempts'),
  );
  expect(alert).toBe('Muitas tentativas de entrar agora. Aguarde alguns segundos e tente de novo.');
});

test('any other failure asks to try again', async () => {
  const alert = await submitWithServerError(new ApiError(0, 'network', 'Failed to fetch'));
  expect(alert).toBe('Não foi possível entrar. Tente de novo.');
});
