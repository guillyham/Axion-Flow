// @vitest-environment happy-dom
// The webhook form offers only the bots the person may have a webhook deliver as, and says why
// when the server refuses one.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import '../../i18n/index.js';
import { apiErrorText } from '../../errors/apiErrorText.js';

const hook = {
  id: 'hook-1',
  name: 'Integração antiga',
  url: 'https://receiver.invalid/hook',
  botUserId: 'bot-broad',
  botName: 'Robô administrador',
  eventTypes: ['task.created'],
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

vi.mock('../../api.js', () => ({
  api: {
    integrationWebhooks: vi.fn(async () => ({ items: [hook] })),
    integrationWebhookBots: vi.fn(async () => ({
      items: [{ id: 'bot-narrow', name: 'Leitor restrito' }],
    })),
    integrationBots: vi.fn(async () => ({
      items: [
        { id: 'bot-broad', name: 'Robô administrador', isActive: true },
        { id: 'bot-narrow', name: 'Leitor restrito', isActive: true },
      ],
    })),
  },
}));

const { WebhookSettings } = await import('./WebhookSettings.js');

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function render() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root!.render(
      <QueryClientProvider client={client}>
        <WebhookSettings />
      </QueryClientProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return container;
}

function button(container: HTMLElement, text: string) {
  return [...container.querySelectorAll('button')].find((item) => item.textContent === text)!;
}

/** Opens Bot responsável and reads the bots its list offers. */
async function botOptions(container: HTMLElement) {
  const field = container.querySelector<HTMLButtonElement>(
    'button[role="combobox"][aria-label="Bot responsável"]',
  );
  await act(async () => field!.click());
  const list = container.querySelector('[role="listbox"][aria-label="Bot responsável"]');
  return [...list!.querySelectorAll('[role="option"]')].map((option) => option.textContent);
}

test('a new webhook offers only the bots the person may pick', async () => {
  const container = await render();
  await act(async () => button(container, 'Adicionar webhook').click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(await botOptions(container)).toEqual(['Leitor restrito']);
  expect(container.textContent).toContain('não veem nada além do que você vê');
});

test('editing a webhook keeps its current bot even when the person could not pick it', async () => {
  const container = await render();
  await act(async () => button(container, 'Editar').click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(await botOptions(container)).toEqual(['Robô administrador', 'Leitor restrito']);
});

test('a refused bot is explained in pt-BR', () => {
  expect(apiErrorText('forbidden', { reason: 'webhook_bot_sees_more' })).toBe(
    'Este bot vê mais do que você. Escolha um bot com acesso igual ou menor que o seu, ou peça a um administrador.',
  );
});
