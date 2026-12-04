// Locked boards stay hidden until explicitly searched for; favourites alone never reveal them.
import { expect, test } from 'vitest';
import { matchingBoards } from './boardSwitcherList.js';
import { queriesToRefresh } from '../live/eventKeys.js';

const boards = [
  { id: 'open', name: 'Sprint 161', isLocked: false, acceptsNewTasks: true },
  { id: 'locked', name: 'Sprint 160', isLocked: true, acceptsNewTasks: false },
  { id: 'team', name: 'Sprint 159', isLocked: false, acceptsNewTasks: false },
];

test('the switcher hides locked boards and boards blocked by a locked team', () => {
  expect(matchingBoards(boards, '').map((board) => board.id)).toEqual(['open']);
});

test('team lock changes refresh board availability for the cards and switcher', () => {
  const filters = queriesToRefresh({
    id: 'e',
    type: 'team.updated',
    entityType: 'team',
    entityId: 'team',
    payload: { isLocked: true },
    occurredAt: '2026-12-01T12:00:00Z',
    actor: { kind: 'user', id: 'u1' },
  });
  expect(filters.some((filter) => filter.queryKey?.[0] === 'boards')).toBe(true);
});

test('manual searches include matching locked boards, including locked favourites and teams', () => {
  expect(matchingBoards(boards, '160', new Set(['locked'])).map((board) => board.id)).toEqual([
    'locked',
  ]);
  expect(matchingBoards(boards, '159').map((board) => board.id)).toEqual(['team']);
  expect(matchingBoards(boards, 'sprint').map((board) => board.id)).toEqual([
    'open',
    'locked',
    'team',
  ]);
  expect(matchingBoards(boards, 'not a board')).toEqual([]);
});

test('clearing a search or entering whitespace hides locked boards even when favourited', () => {
  expect(matchingBoards(boards, '', new Set(['locked', 'team'])).map((board) => board.id)).toEqual([
    'open',
  ]);
  expect(matchingBoards(boards, '   ', new Set(['locked'])).map((board) => board.id)).toEqual([
    'open',
  ]);
});
