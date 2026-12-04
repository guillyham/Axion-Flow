// @vitest-environment happy-dom
// Regression: saying Criar to a chain's next follow-up reloaded every task and every board part on
// screen (each column, the board, its people, rules and charts), and then the follow-up's live
// event reloaded what it changes again. The event alone is enough: `followup.created` reloads
// every task's summary and chain panel and the new task's board (live/eventKeys.ts), for whoever
// said Criar as for everyone else.
import type { NextFollowupResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { useTaskActions, type TaskActions } from '../task/useTaskActions.js';
import { FollowupListPrompt } from './FollowupListPrompt.js';
import { FollowupPromptProvider, useOfferFollowup } from './FollowupPrompt.js';

const BOARD = 'board-1';
const followup = (id: string): NextFollowupResponse => ({
  id,
  title: `[DEV] 3 - Cadastro ${id}`,
  typeName: 'Desenvolvimento',
});
let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
});

async function show(queryClient: QueryClient, element: ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(<QueryClientProvider client={queryClient}>{element}</QueryClientProvider>),
  );
}

/** A query on screen whose `queryFn` counts how often it is asked for. */
async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => ({}));
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await act(async () => {});
  queryFn.mockClear();
  return queryFn;
}

/** The main task's screen and its board, open while the follow-up is created. */
async function taskAndBoardOnScreen(queryClient: QueryClient) {
  return {
    summary: await onScreen(queryClient, keys.task(3)),
    chain: await onScreen(queryClient, keys.taskChainHistory(3)),
    time: await onScreen(queryClient, keys.taskTime(3)),
    column: await onScreen(queryClient, keys.column(BOARD, 'doing', 'position', {})),
    board: await onScreen(queryClient, keys.board(BOARD)),
    people: await onScreen(queryClient, keys.boardPeople(BOARD)),
  };
}

function expectNotAskedFor(requests: Record<string, ReturnType<typeof vi.fn>>) {
  for (const [part, request] of Object.entries(requests)) {
    expect(request, part).not.toHaveBeenCalled();
  }
}

function clickButton(label: string) {
  const button = [...container!.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === label,
  );
  return act(async () => button!.click());
}

function DeliveredMove() {
  const offer = useOfferFollowup();
  useEffect(() => offer(followup('f1')), [offer]);
  return null;
}

it('Criar in the delivery prompt asks for nothing more: the follow-up’s event reloads it', async () => {
  const create = vi.spyOn(api, 'createFollowup').mockResolvedValue({} as never);
  const queryClient = new QueryClient();
  const requests = await taskAndBoardOnScreen(queryClient);
  await show(
    queryClient,
    <FollowupPromptProvider>
      <DeliveredMove />
    </FollowupPromptProvider>,
  );

  await clickButton('Criar');

  expect(create).toHaveBeenCalledWith('f1');
  expectNotAskedFor(requests);
});

it('Criar in the bulk delivery prompt asks for nothing more either', async () => {
  const create = vi.spyOn(api, 'createFollowup').mockResolvedValue({} as never);
  const queryClient = new QueryClient();
  const requests = await taskAndBoardOnScreen(queryClient);
  await show(
    queryClient,
    <FollowupListPrompt followups={[followup('f1'), followup('f2')]} onClose={() => {}} />,
  );

  await clickButton('Criar todas');

  expect(create).toHaveBeenCalledTimes(2);
  expectNotAskedFor(requests);
});

it('Criar in the task’s chain panel asks for nothing more either', async () => {
  const create = vi.spyOn(api, 'createFollowup').mockResolvedValue({} as never);
  const queryClient = new QueryClient();
  const requests = await taskAndBoardOnScreen(queryClient);
  let actions: TaskActions | undefined;
  function ChainPanel() {
    actions = useTaskActions({
      number: 3,
      boardId: BOARD,
      assignees: [],
    } as unknown as TaskResponse);
    return null;
  }
  await show(queryClient, <ChainPanel />);

  await act(async () => actions!.createFollowup('f1'));

  expect(create).toHaveBeenCalledWith('f1');
  expectNotAskedFor(requests);
});
