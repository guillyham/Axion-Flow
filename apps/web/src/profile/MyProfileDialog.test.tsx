// Meu perfil as a section list on the left (owner pick B, 2026-12-03): Perfil, Preferências, Senha
// and API, one shown at a time beside the list, and nothing about the API credentials asked of the
// server until the person asks to see or copy them.
// @vitest-environment happy-dom
import type { MyProfileResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api, type Me } from '../api.js';
import { keys } from '../queries.js';
import { MyProfileDialog } from './MyProfileDialog.js';

const profile: MyProfileResponse = {
  id: 'person',
  username: 'felipe',
  name: 'Felipe',
  email: 'felipe@example.com',
  locale: 'pt-BR',
  companyTimeZone: 'America/Sao_Paulo',
  timeZone: null,
  photoUrl: null,
};

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;
let loadCredentials: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  loadCredentials = vi
    .spyOn(api, 'ensureMyApiCredentials')
    .mockResolvedValue({ appKey: 'key', userToken: 'token' });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.myProfile, profile);
  client.setQueryData(keys.me, { id: profile.id, name: profile.name } as Me);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <MyProfileDialog onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
});

const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const tabNamed = (name: string) => tabs().find((tab) => tab.textContent === name)!;
const visiblePanel = () =>
  [...container.querySelectorAll<HTMLElement>('[role="tabpanel"]')].find((panel) => !panel.hidden)!;

test('the sections are listed on the left, and Perfil shows first', () => {
  expect(tabs().map((tab) => tab.textContent)).toEqual(['Perfil', 'Preferências', 'Senha', 'API']);
  expect(container.querySelector('[role="tablist"]')!.getAttribute('aria-orientation')).toBe(
    'vertical',
  );
  expect(tabNamed('Perfil').getAttribute('aria-selected')).toBe('true');
  const labels = [...visiblePanel().querySelectorAll('label')].map((label) => label.textContent);
  expect(labels).toEqual(['Nome (obrigatório)', 'E-mail', 'Língua']);
});

test('choosing a section shows only that one, and the arrow keys move down the list', () => {
  act(() => tabNamed('Preferências').click());
  expect(visiblePanel().getAttribute('aria-labelledby')).toBe(tabNamed('Preferências').id);
  expect(visiblePanel().textContent).toContain('Fuso horário');
  expect(visiblePanel().textContent).toContain('Ao abrir uma tarefa');
  expect(visiblePanel().textContent).toContain('Botão do meio numa aba');
  expect(visiblePanel().textContent).toContain('Salvar descrição automaticamente');

  act(() => {
    tabNamed('Preferências').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
  });
  expect(tabNamed('Senha').getAttribute('aria-selected')).toBe('true');
  expect(visiblePanel().querySelectorAll('input[type="password"]')).toHaveLength(3);
});

test('each preference has a one-line hint, with the longer explanation behind its help mark', () => {
  act(() => tabNamed('Preferências').click());
  const hints = [...visiblePanel().querySelectorAll('.profile-field__hint')].map(
    (hint) => hint.textContent,
  );
  expect(hints).toEqual([
    'Ctrl+clique abre numa nova aba do navegador.',
    'Em Eu › Tarefas para mim, ordenado Por prioridade.',
    'Concluir e sair da tarefa sempre salvam.',
  ]);
  const helpTexts = [...visiblePanel().querySelectorAll('[role="tooltip"]')].map(
    (tip) => tip.textContent,
  );
  expect(helpTexts).toHaveLength(6);
  expect(helpTexts[0]).toContain('Um clique numa tarefa sempre a abre numa aba.');
  expect(helpTexts[1]).toContain('Fecha a aba: o clique com o botão do meio (a rodinha)');
  expect(helpTexts[2]).toContain('Ligado: cada tela que você abre');
  expect(helpTexts[3]).toContain('Ligado: um clique na área escurecida');
  expect(helpTexts[4]).toContain('Fica em primeiro: o play leva a tarefa para o 1º lugar');
  expect(helpTexts[5]).toContain('conta a partir da primeira alteração ainda não salva');
});

// Owner request 2026-12-10: the middle button on a task tab closes it, or does what it did before.
test('"Botão do meio numa aba" starts on Fecha a aba, and Salvar saves the other choice', async () => {
  const saved = vi.spyOn(api, 'updatePreferences').mockImplementation(async (changes) => ({
    ...(await import('@rr/shared')).normalisePreferences(undefined),
    ...changes,
  }));
  vi.spyOn(api, 'updateMyProfile').mockResolvedValue(profile);
  act(() => tabNamed('Preferências').click());
  const field = [...visiblePanel().querySelectorAll<HTMLElement>('[role="group"]')].find(
    (group) =>
      document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent ===
      'Botão do meio numa aba',
  )!;
  const choice = (name: string) =>
    [...field.querySelectorAll<HTMLButtonElement>('.segmented__option')].find(
      (button) => button.textContent === name,
    )!;
  expect(choice('Fecha a aba').getAttribute('aria-pressed')).toBe('true');
  expect(choice('Abre numa nova aba do navegador').getAttribute('aria-pressed')).toBe('false');

  act(() => choice('Abre numa nova aba do navegador').click());
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });

  await vi.waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]![0]).toEqual({ tabMiddleClick: 'openInBrowserTab' });
});

// Owner request 2026-12-11: a click outside a modal closes it, for who turns that on.
test('"Fechar janelas ao clicar fora" starts off, and Salvar turns it on', async () => {
  const saved = vi.spyOn(api, 'updatePreferences').mockImplementation(async (changes) => ({
    ...(await import('@rr/shared')).normalisePreferences(undefined),
    ...changes,
  }));
  vi.spyOn(api, 'updateMyProfile').mockResolvedValue(profile);
  act(() => tabNamed('Preferências').click());
  const toggle = [...visiblePanel().querySelectorAll<HTMLInputElement>('[role="switch"]')].find(
    (input) => input.closest('label')?.textContent === 'Fechar janelas ao clicar fora',
  )!;
  expect(toggle.checked).toBe(false);
  expect(container.querySelector('form')!.getAttribute('data-unsaved')).toBeNull();

  act(() => toggle.click());
  expect(container.querySelector('form')!.getAttribute('data-unsaved')).toBe('true');
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });

  await vi.waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]![0]).toEqual({ closeModalsOnOutsideClick: true });
});

// Owner idea 2026-12-21: every screen the person opens also gets a tab, for who turns that on.
const screenTabsSwitch = () =>
  [...visiblePanel().querySelectorAll<HTMLInputElement>('[role="switch"]')].find(
    (input) => input.closest('label')?.textContent === 'Abrir telas em abas',
  )!;

test('"Abrir telas em abas" starts off, and Salvar turns it on', async () => {
  const saved = vi.spyOn(api, 'updatePreferences').mockImplementation(async (changes) => ({
    ...(await import('@rr/shared')).normalisePreferences(undefined),
    ...changes,
  }));
  vi.spyOn(api, 'updateMyProfile').mockResolvedValue(profile);
  act(() => tabNamed('Preferências').click());
  expect(screenTabsSwitch().checked).toBe(false);

  act(() => screenTabsSwitch().click());
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });

  await vi.waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]![0]).toEqual({ openScreensInTabs: true });
});

test('turning "Abrir telas em abas" off closes the screen tabs', async () => {
  const { normalisePreferences } = await import('@rr/shared');
  const preferences = {
    ...normalisePreferences(undefined),
    openScreensInTabs: true,
    screenTabs: ['/equipes', '/projetos'],
  };
  client.setQueryData(keys.me, { id: profile.id, name: profile.name, preferences } as Me);
  act(() => root.unmount());
  root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <MyProfileDialog onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  const saved = vi.spyOn(api, 'updatePreferences').mockImplementation(async (changes) => ({
    ...preferences,
    ...changes,
  }));
  vi.spyOn(api, 'updateMyProfile').mockResolvedValue(profile);
  act(() => tabNamed('Preferências').click());
  expect(screenTabsSwitch().checked).toBe(true);

  act(() => screenTabsSwitch().click());
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });

  await vi.waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]![0]).toEqual({ openScreensInTabs: false, screenTabs: [] });
});

// Owner request 2026-12-10: what play does in Eu › Por prioridade is the person's own setting.
test('"Play em Por prioridade" starts on Fica em primeiro, and Salvar saves the other choice', async () => {
  const saved = vi.spyOn(api, 'updatePreferences').mockImplementation(async (changes) => ({
    ...(await import('@rr/shared')).normalisePreferences(undefined),
    ...changes,
  }));
  vi.spyOn(api, 'updateMyProfile').mockResolvedValue(profile);
  act(() => tabNamed('Preferências').click());
  const choice = (name: string) =>
    [...visiblePanel().querySelectorAll<HTMLButtonElement>('.segmented__option')].find(
      (button) => button.textContent === name,
    )!;
  expect(choice('Fica em primeiro').getAttribute('aria-pressed')).toBe('true');
  expect(choice('Volta ao lugar').getAttribute('aria-pressed')).toBe('false');

  act(() => choice('Volta ao lugar').click());
  await act(async () => {
    container.querySelector('form')!.requestSubmit();
  });

  await vi.waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]![0]).toEqual({ priorityOnPlay: 'returnsToPlace' });
});

test('opening Meu perfil, even on the API section, does not fetch the API credentials', () => {
  act(() => tabNamed('API').click());
  expect(visiblePanel().textContent).toContain('App Key');
  expect(loadCredentials).not.toHaveBeenCalled();
});
