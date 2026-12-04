// Meu perfil › API (owner request 2026-12-03): the App Key and user token are masked until the
// person asks for them, and the pair is fetched only then, so opening the profile no longer sends
// the token over the wire. Copiar copies without showing; a failed load can be retried; Gerar
// novas credenciais asks first, because the old pair stops working at once.
// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { ApiCredentialsSection } from './ApiCredentialsSection.js';

const pair = { appKey: '8f3816b1085629e824f53eef31912234', userToken: 'token-for-this-user' };

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  client = new QueryClient();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
});

function renderSection() {
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <ApiCredentialsSection userId="owner" />
      </QueryClientProvider>,
    ),
  );
}

const button = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent === name,
  );
const values = () =>
  [...container.querySelectorAll<HTMLInputElement>('input')].map((input) => input.value);

async function settle(check: () => void) {
  await act(async () => {
    await vi.waitFor(check);
  });
}

test('both values start masked, and nothing is fetched until the person asks', () => {
  const load = vi.spyOn(api, 'ensureMyApiCredentials').mockResolvedValue(pair);
  renderSection();

  expect(values()).toEqual(['', '']);
  expect(container.textContent).toContain('App Key');
  expect(container.textContent).toContain('Token do usuário');
  expect(button('Mostrar App Key')).toBeDefined();
  expect(button('Mostrar Token do usuário')).toBeDefined();
  expect(load).not.toHaveBeenCalled();
});

test('Mostrar fetches the pair and shows that one value; Ocultar masks it again', async () => {
  const load = vi.spyOn(api, 'ensureMyApiCredentials').mockResolvedValue(pair);
  renderSection();

  await act(async () => button('Mostrar Token do usuário')!.click());
  await settle(() => expect(values()).toEqual(['', pair.userToken]));
  expect(container.querySelectorAll('input')[1]!.readOnly).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);

  act(() => button('Ocultar Token do usuário')!.click());
  expect(values()).toEqual(['', '']);
});

test('Copiar puts the value on the clipboard without showing it', async () => {
  vi.spyOn(api, 'ensureMyApiCredentials').mockResolvedValue(pair);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
  renderSection();

  await act(async () => button('Copiar App Key')!.click());
  await settle(() => expect(writeText).toHaveBeenCalledWith(pair.appKey));
  await settle(() => expect(container.textContent).toContain('App Key copiada.'));
  expect(values()).toEqual(['', '']);
});

test('a load error offers a retry that obtains the same server-owned pair', async () => {
  const load = vi
    .spyOn(api, 'ensureMyApiCredentials')
    .mockRejectedValueOnce(new Error('Tente novamente'))
    .mockResolvedValue(pair);
  renderSection();

  await act(async () => button('Mostrar App Key')!.click());
  await settle(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
  await act(async () => button('Tentar de novo')!.click());
  await settle(() => expect(values()).toEqual([pair.appKey, '']));
  expect(load).toHaveBeenCalledTimes(2);
});

test('Gerar novas credenciais asks first; Cancelar keeps the pair', () => {
  const rotate = vi.spyOn(api, 'regenerateMyApiCredentials');
  renderSection();

  act(() => button('Gerar novas credenciais')!.click());
  expect(container.textContent).toContain('As credenciais atuais param de funcionar na hora.');
  act(() => button('Cancelar')!.click());
  expect(button('Gerar novas credenciais')).toBeDefined();
  expect(rotate).not.toHaveBeenCalled();
});

test('confirming replaces the pair without submitting the profile form', async () => {
  vi.spyOn(api, 'ensureMyApiCredentials')
    .mockResolvedValueOnce({ appKey: 'old-key', userToken: 'old-token' })
    .mockResolvedValue({ appKey: 'new-key', userToken: 'new-token' });
  const rotate = vi
    .spyOn(api, 'regenerateMyApiCredentials')
    .mockResolvedValue({ appKey: 'new-key', userToken: 'new-token' });
  renderSection();
  await act(async () => button('Mostrar App Key')!.click());
  await settle(() => expect(values()).toEqual(['old-key', '']));

  act(() => button('Gerar novas credenciais')!.click());
  const confirm = button('Gerar novas')!;
  expect(confirm.type).toBe('button');
  await act(async () => confirm.click());

  await settle(() => expect(values()).toEqual(['new-key', '']));
  expect(rotate).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('As anteriores deixaram de funcionar');
});
