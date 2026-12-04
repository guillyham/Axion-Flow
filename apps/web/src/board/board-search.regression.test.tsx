// @vitest-environment happy-dom
// One board search must reach every column and the counts of collapsed stages too.
import type { StageResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { useBoardColumns } from './useBoardColumns.js';
import { useColumns } from './useColumns.js';

vi.mock('./useColumns.js', () => ({ useColumns: vi.fn(() => ({ tasks: new Map() })) }));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: vi.fn(() => ({ data: new Map() })),
}));

test('one board search filters all columns and their counts, clears, and stays scoped to its board', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  let board!: ReturnType<typeof useBoardColumns>;
  const stages = [
    { id: 'backlog', timeBehaviour: 'not_counting' },
    { id: 'working', timeBehaviour: 'counting' },
  ] as StageResponse[];
  function Board({ id }: { id: string }) {
    board = useBoardColumns(id, stages, { urgent: 'true' });
    return null;
  }
  try {
    act(() => root.render(<Board id="first" />));
    act(() => board.onSearch('needle'));
    const columnKeys = vi.mocked(useColumns).mock.lastCall![0];
    expect(columnKeys.map((key) => key.filters)).toEqual([
      { urgent: 'true', search: 'needle' },
      { urgent: 'true', search: 'needle' },
    ]);
    expect(vi.mocked(useQuery).mock.lastCall![0].queryKey).toEqual([
      'board',
      'first',
      'tasks',
      'counts',
      { urgent: 'true', search: 'needle' },
    ]);
    act(() => root.render(<Board id="second" />));
    expect(board.search).toBe('');
    act(() => root.render(<Board id="first" />));
    expect(board.search).toBe('needle');
    act(() => board.clearSearch());
    expect(board.search).toBe('');
    expect(
      vi.mocked(useColumns).mock.lastCall![0].every((key) => key.filters.search === undefined),
    ).toBe(true);
  } finally {
    act(() => root.unmount());
  }
});
