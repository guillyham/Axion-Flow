// @vitest-environment happy-dom
// Configurações › Usuários › a person › Acesso: an administrator gives a temporary password or
// ends the person's sessions, and is told what happened. Requests are mocked.
import type { UserResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { PersonAccessSection } from './PersonAccessSection.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: { setTemporaryPassword: vi.fn(), endUserSessions: vi.fn() },
}));

const person = { id: '01PERSON', name: 'Rita Souza' } as UserResponse;

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <PersonAccessSection person={person} />
      </QueryClientProvider>,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === text)!;
const statusText = () => container.querySelector('[role="status"]')?.textContent;

test('Redefinir senha suggests a generated password and sets the one shown', async () => {
  vi.mocked(api.setTemporaryPassword).mockResolvedValue(undefined);

  await act(async () => button('Redefinir senha').click());
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Senha temporária de Rita Souza"]',
  )!;
  const suggested = input.value;
  expect(suggested).toHaveLength(16);
  await act(async () => button('Definir senha temporária').click());

  expect(api.setTemporaryPassword).toHaveBeenCalledWith('01PERSON', { password: suggested });
  expect(statusText()).toBe(
    'Senha temporária definida. Rita Souza saiu de todos os aparelhos e vai escolher uma nova senha no próximo login.',
  );
});

test('a temporary password that is too short is caught before anything is sent', async () => {
  await act(async () => button('Redefinir senha').click());
  const input = container.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'abc');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await act(async () => button('Definir senha temporária').click());

  expect(api.setTemporaryPassword).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
    /pelo menos \d+ caracteres/,
  );
});

test('Encerrar sessões signs the person out and says the password stays', async () => {
  vi.mocked(api.endUserSessions).mockResolvedValue(undefined);

  await act(async () => button('Encerrar sessões').click());

  expect(api.endUserSessions).toHaveBeenCalledWith('01PERSON');
  expect(statusText()).toBe(
    'Sessões encerradas: Rita Souza precisa entrar de novo em todos os aparelhos. A senha continua a mesma.',
  );
});
