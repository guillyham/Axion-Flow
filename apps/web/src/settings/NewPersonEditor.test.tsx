// @vitest-environment happy-dom
// Configurações › Usuários › Adicionar usuário: the initial password is required (owner decision
// 2026-12-07), its minimum length is written under the field, and Salvar waits for it. Requests
// are mocked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { NewPersonEditor } from './NewPersonEditor.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: { createUser: vi.fn() },
}));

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
        <NewPersonEditor
          teams={[]}
          profiles={[]}
          binder={{ isAdministrator: true, isSetupAccount: false, permissions: [], reaches: {} }}
          mayEdit={false}
          mayEditCalendar={false}
          onBack={() => {}}
        />
      </QueryClientProvider>,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

const input = (label: string) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const saveButton = () =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === 'Salvar')!;

async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('the initial password is not marked optional, and its rule is written under it', () => {
  const password = input('Senha inicial da nova pessoa');
  const hint = document.getElementById(password.getAttribute('aria-describedby')!);

  expect(password.closest('label')!.textContent).not.toContain('opcional');
  expect(password.required).toBe(true);
  expect(hint?.textContent).toBe(
    'Pelo menos 8 caracteres. No primeiro acesso, a pessoa troca por uma senha só dela.',
  );
});

test('Salvar waits for an initial password of at least eight characters', async () => {
  await type(input('Nome da nova pessoa'), 'Rita Souza');
  expect(saveButton().disabled).toBe(true);

  await type(input('Senha inicial da nova pessoa'), '1234567');
  expect(saveButton().disabled).toBe(true);

  await type(input('Senha inicial da nova pessoa'), '12345678');
  expect(saveButton().disabled).toBe(false);
});
