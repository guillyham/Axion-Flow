// @vitest-environment happy-dom
// The password change after an administrator's reset: the person must choose their own password,
// different from the temporary one, before going on to the boards. Requests are mocked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../api.js';
import '../i18n/index.js';
import { PasswordChangeScreen } from './password-change.js';

const navigate = vi.fn();
vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: { changeMyPassword: vi.fn(), logout: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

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

async function show() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <PasswordChangeScreen />
      </QueryClientProvider>,
    );
  });
}

async function fill(temporary: string, next: string, again: string) {
  const [first, second, third] = [...container.querySelectorAll('input')];
  for (const [input, value] of [
    [first!, temporary],
    [second!, next],
    [third!, again],
  ] as const) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await act(async () => container.querySelector('form')!.requestSubmit());
}

const alertText = () => container.querySelector('[role="alert"]')?.textContent;

test('asks for the temporary password and a new one, then goes on to the boards', async () => {
  vi.mocked(api.changeMyPassword).mockResolvedValue(undefined);
  await show();
  expect(container.querySelector('h1')?.textContent).toBe('Escolha uma nova senha');

  await fill('temporaria-123', 'minha-senha-nova', 'minha-senha-nova');

  expect(api.changeMyPassword).toHaveBeenCalledWith({
    currentPassword: 'temporaria-123',
    newPassword: 'minha-senha-nova',
  });
  expect(navigate).toHaveBeenCalledWith({ to: '/boards' });
});

test('two different new passwords are caught before anything is sent', async () => {
  await show();

  await fill('temporaria-123', 'minha-senha-nova', 'outra-senha-nova');

  expect(alertText()).toBe('As duas novas senhas não são iguais.');
  expect(api.changeMyPassword).not.toHaveBeenCalled();
});

test('the server refusing the temporary password again says why, and stays', async () => {
  vi.mocked(api.changeMyPassword).mockRejectedValue(
    new ApiError(422, 'password_unchanged', 'A nova senha precisa ser diferente da atual.'),
  );
  await show();

  await fill('temporaria-123', 'temporaria-123', 'temporaria-123');

  expect(alertText()).toBe('A nova senha precisa ser diferente da atual.');
  expect(navigate).not.toHaveBeenCalled();
});

test('Sair logs out and goes back to the login', async () => {
  vi.mocked(api.logout).mockResolvedValue(undefined);
  await show();
  const logOut = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sair');

  await act(async () => logOut!.click());

  expect(api.logout).toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith({ to: '/login' });
});
