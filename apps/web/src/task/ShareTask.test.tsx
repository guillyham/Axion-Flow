// @vitest-environment happy-dom
// Compartilhar tarefa, in the task's ⋯ menu (owner request 2026-12-09): a dialog with a
// searchable list of people and a note; "Compartilhar" sends the task. People who cannot see the
// task are marked; choosing one asks first, in the dialog, whether they may become followers.
// Someone who sees the task only as a follower cannot make others follow it, so those people are
// greyed out for them. Requests are mocked; nothing reaches the network.
import type { SharePersonResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { ShareTaskDialog } from './ShareTaskDialog.js';

vi.mock('../api.js', () => ({
  api: { me: vi.fn(), sharePeople: vi.fn(), shareTask: vi.fn() },
}));

const marcio: SharePersonResponse = {
  id: '01JUSER0000000000000MARCIO',
  name: 'Márcio Quadro',
  seesTask: true,
};
const bia: SharePersonResponse = {
  id: '01JUSER000000000000000BIA0',
  name: 'Bia Lima',
  seesTask: true,
};
const otto: SharePersonResponse = {
  id: '01JUSER00000000000000OTTO0',
  name: 'Otto Fora',
  seesTask: false,
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  onClose = vi.fn<() => void>();
  vi.mocked(api.sharePeople).mockResolvedValue([marcio, bia, otto]);
  vi.mocked(api.shareTask).mockResolvedValue({ sharedWith: [] });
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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function show({ canOpenBoard = true } = {}) {
  client.setQueryData<Partial<Me>>(keys.me, { id: '01JUSER000000000000000ANA0', role: 'member' });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ShareTaskDialog taskNumber={64263} canOpenBoard={canOpenBoard} onClose={onClose} />
      </QueryClientProvider>,
    );
  });
  await settle();
}

const personBox = (name: string) =>
  [...container.querySelectorAll<HTMLLabelElement>('label')]
    .find((label) => label.textContent?.includes(name))!
    .querySelector('input')!;
const buttonNamed = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === name,
  )!;

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await settle();
}

async function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = Object.getPrototypeOf(element) as object;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openPanel(options?: { canOpenBoard?: boolean }) {
  await show(options);
}

test('the dialog is named for the task, and Cancelar closes it', async () => {
  await openPanel();

  const dialog = container.querySelector('dialog')!;
  const heading = dialog.querySelector(`#${CSS.escape(dialog.getAttribute('aria-labelledby')!)}`);
  expect(heading?.textContent).toBe('Compartilhar a tarefa #64263');
  await click(buttonNamed('Cancelar'));
  expect(onClose).toHaveBeenCalled();
});

test('choosing two people and writing a note sends the task to them with it', async () => {
  await openPanel();

  await click(personBox('Márcio Quadro'));
  await click(personBox('Bia Lima'));
  await type(container.querySelector('textarea')!, 'Dá uma olhada');
  await click(buttonNamed('Compartilhar'));

  expect(api.shareTask).toHaveBeenCalledWith(64263, {
    userIds: [marcio.id, bia.id],
    note: 'Dá uma olhada',
  });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    'Compartilhada com Márcio Quadro e Bia Lima',
  );
  expect(container.querySelector('textarea')).toBeNull();
  await click(buttonNamed('Fechar'));
  expect(onClose).toHaveBeenCalled();
});

test('the search narrows the people listed', async () => {
  await openPanel();

  await type(container.querySelector<HTMLInputElement>('input[type="text"]')!, 'bia');

  const people = container.querySelector('[role="group"]')!;
  const names = [...people.querySelectorAll('label')].map((label) => label.textContent);
  expect(names).toEqual([expect.stringContaining('Bia Lima')]);
});

test('someone who cannot see the task is marked, and choosing them asks before sharing', async () => {
  await openPanel();
  expect(container.textContent).toContain('Não vê esta tarefa');

  await click(personBox('Otto Fora'));
  await click(buttonNamed('Compartilhar'));

  expect(api.shareTask).not.toHaveBeenCalled();
  expect(container.textContent).toContain(
    'Otto Fora não vê esta tarefa. Ao compartilhar, passa a segui-la.',
  );
  await click(buttonNamed('Compartilhar e adicionar como seguidor'));
  expect(api.shareTask).toHaveBeenCalledWith(64263, {
    userIds: [otto.id],
    note: null,
    addAsFollowers: true,
  });
});

test('Voltar on that question sends nothing and keeps the choice', async () => {
  await openPanel();
  await click(personBox('Otto Fora'));
  await click(buttonNamed('Compartilhar'));

  await click(buttonNamed('Voltar'));

  expect(api.shareTask).not.toHaveBeenCalled();
  expect(personBox('Otto Fora').checked).toBe(true);
});

test('for someone who sees the task only as a follower, people who cannot see it are greyed out', async () => {
  await openPanel({ canOpenBoard: false });

  expect(personBox('Otto Fora').disabled).toBe(true);
  expect(personBox('Márcio Quadro').disabled).toBe(false);
});

test('a note over 500 characters cannot be sent', async () => {
  await openPanel();
  await click(personBox('Márcio Quadro'));

  await type(container.querySelector('textarea')!, 'x'.repeat(501));

  expect(buttonNamed('Compartilhar').disabled).toBe(true);
});

test('nobody chosen: Compartilhar is off', async () => {
  await openPanel();
  expect(buttonNamed('Compartilhar').disabled).toBe(true);
});

// Final review (2026-12-09): someone lost access after the list was read. The server's 409 names
// them; the question must name them too, and its button must send addAsFollowers.
test('a 409 for someone the list still says sees the task asks about that person', async () => {
  const refused = Object.assign(new Error('needs followers'), {
    code: 'needs_followers',
    details: { userIds: [bia.id] },
  });
  vi.mocked(api.shareTask).mockRejectedValueOnce(refused);
  await openPanel();
  await click(personBox('Bia Lima'));

  await click(buttonNamed('Compartilhar'));

  expect(container.textContent).toContain(
    'Bia Lima não vê esta tarefa. Ao compartilhar, passa a segui-la.',
  );
  await click(buttonNamed('Compartilhar e adicionar como seguidor'));
  expect(api.shareTask).toHaveBeenLastCalledWith(64263, {
    userIds: [bia.id],
    note: null,
    addAsFollowers: true,
  });
});
