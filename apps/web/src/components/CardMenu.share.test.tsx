// @vitest-environment happy-dom
// "Compartilhar tarefa" in the task's ⋯ menu, on a card and in the task screen alike (owner
// decision 2026-12-09): it opens the share dialog. Guests share nothing, so they get no item.
import type { TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { CardMenu } from './CardMenu.js';

vi.mock('../api.js', () => ({ api: { sharePeople: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../permissions/can.js', () => ({ useCan: () => true }));
vi.mock('../task/taskOpening.js', () => ({ useOpenInWindowOnce: () => vi.fn() }));

const task = {
  number: 64263,
  boardId: 'b1',
  stageId: 's1',
  canOpenBoard: true,
  canDelete: true,
} as TaskResponse;

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  vi.mocked(api.sharePeople).mockResolvedValue([]);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.resetAllMocks();
});

async function openMenu(role: string) {
  client.setQueryData<Partial<Me>>(keys.me, { id: '01JUSER000000000000000ANA0', role } as Me);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CardMenu task={task} />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    container.querySelector<HTMLButtonElement>('.card-menu__button')!.click();
  });
}

const items = () =>
  [...container.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

test('the menu offers Compartilhar tarefa after Copiar link; it opens the share dialog', async () => {
  await openMenu('member');

  expect(items()).toEqual([
    'Abrir em janela',
    'Criar a partir desta',
    'Copiar link',
    'Compartilhar tarefa',
    'Apagar',
  ]);
  const share = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === 'Compartilhar tarefa',
  )!;
  await act(async () => share.click());

  expect(container.querySelector('dialog')?.textContent).toContain('Compartilhar a tarefa #64263');
});

test('a guest gets no Compartilhar tarefa', async () => {
  await openMenu('guest');

  expect(items()).not.toContain('Compartilhar tarefa');
});
