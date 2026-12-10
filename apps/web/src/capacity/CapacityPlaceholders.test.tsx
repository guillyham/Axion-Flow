// @vitest-environment happy-dom
// Owner, 2026-12-10: Capacidade and the Gráficos do sprint said only "Carregando…" while the
// server worked the numbers out. Now each screen is drawn at once: the sprint's name and dates in
// the Capacidade header, the balance card and participant rows in grey, and the five chart cards
// with a grey box where each chart will be. Screen readers hear one "Carregando…" per part.
import type { BoardDetailResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { SprintChartsDialog } from '../components/SprintChartsDialog.js';
import { boardQuery } from '../queries.js';
import { CapacityDialog } from './CapacityDialog.js';

vi.mock('../api.js', async (original) => {
  const actual = await original<typeof import('../api.js')>();
  return {
    ...actual,
    api: { ...actual.api, board: vi.fn(), boardCapacity: vi.fn(), boardCharts: vi.fn() },
  };
});

const BOARD = 'board-1';
const board = {
  id: BOARD,
  name: 'Sprint 12',
  isSprint: true,
  sprintStartsOn: '2026-12-01',
  sprintEndsOn: '2026-12-14',
  allowedBoardActions: [],
} as unknown as BoardDetailResponse;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.mocked(api.board).mockReset();
  vi.mocked(api.boardCapacity).mockReset();
  vi.mocked(api.boardCharts).mockReset();
});

/** Mounts with the board already loaded (the dialogs open from it) and the numbers on their way. */
function mount(node: React.ReactNode) {
  const never = () => new Promise<never>(() => {});
  vi.mocked(api.boardCapacity).mockImplementation(never);
  vi.mocked(api.boardCharts).mockImplementation(never);
  vi.mocked(api.board).mockImplementation(never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(boardQuery(BOARD).queryKey, board);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  cleanups.push(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });
  return container;
}

function statusNames(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="status"]')].map(
    (element) => element.getAttribute('aria-label') ?? '',
  );
}

test('Capacidade names its sprint and draws grey rows while the capacity loads', () => {
  const container = mount(<CapacityDialog boardId={BOARD} onClose={() => {}} />);

  const header = container.querySelector('.modal__header')!;
  expect(header.textContent).toContain('Sprint 12');
  expect(header.querySelector('time[datetime="2026-12-01"]')).not.toBeNull();
  expect(header.querySelector('time[datetime="2026-12-14"]')).not.toBeNull();

  expect(statusNames(container)).toEqual(['Carregando a capacidade…']);
  expect(container.querySelector('.capacity-sprint[aria-busy="true"]')).not.toBeNull();
  expect(container.querySelectorAll('.capacity-person--placeholder').length).toBeGreaterThan(0);
  expect(container.textContent).not.toContain('Carregando…');
  // The board was already there: nothing asks for it again.
  expect(api.board).not.toHaveBeenCalled();
});

test('a person’s Capacidade still says it is loading in words', () => {
  const container = mount(<CapacityDialog userId="user-1" onClose={() => {}} />);
  expect(container.querySelector('.capacity-person--placeholder')).toBeNull();
  expect(container.querySelector('.modal__body')!.textContent).toBe('Carregando…');
});

test('Gráficos do sprint draws its five cards and the balance card while they load', () => {
  const container = mount(<SprintChartsDialog boardId={BOARD} onClose={() => {}} />);

  const cards = [...container.querySelectorAll('.sprint-chart')];
  expect(cards.map((card) => card.getAttribute('data-chart'))).toEqual([
    'burndown',
    'burnup',
    'scopeChurn',
    'cumulativeFlow',
    'cycleTime',
  ]);
  for (const card of cards) {
    expect(card.querySelector('h3')!.textContent).not.toBe('');
    const placeholder = card.querySelector<HTMLElement>('.sprint-chart__placeholder')!;
    expect(placeholder.style.height).toBe('190px');
    expect(placeholder.getAttribute('aria-hidden')).toBe('true');
  }
  expect(statusNames(container)).toEqual(['Carregando a capacidade…', 'Carregando os gráficos…']);
  expect(container.querySelector('.capacity-balance--placeholder')).not.toBeNull();
  expect(container.textContent).not.toContain('Carregando');
});
