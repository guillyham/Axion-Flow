// How "Buscar em tudo" groups the API's answer and how the arrows walk it.
import type { SearchResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { flatOptions, nextChoosable, searchSections } from './searchOptions.js';

const task = {
  number: 58877,
  title: 'PagamentoExemplo Cliente Demo - Alteração de valor',
  boardId: 'board-1',
  boardName: 'Produto Exemplo',
  stageName: 'Pausado',
  isDelivered: false,
  isUrgent: false,
  matchedIn: 'number' as const,
  assignee: null,
};

const empty: SearchResponse = { tasks: [], boards: [], projects: [], clients: [], people: [] };

const everything: SearchResponse = {
  tasks: [task],
  boards: [{ id: 'board-1', name: 'Produto Exemplo' }],
  projects: [{ id: 'project-1', name: 'Cliente Demo', clientName: 'Cliente Demo Telecom' }],
  clients: [{ id: 'client-1', name: 'Cliente Demo Telecom' }],
  people: [{ id: 'user-1', name: 'Márcio Membro', username: 'marcio' }],
};

describe('searchSections', () => {
  it('lists tasks, boards, projects, clients and people, in that order', () => {
    expect(searchSections(everything).map((section) => section.group)).toEqual([
      'tasks',
      'boards',
      'projects',
      'clients',
      'people',
    ]);
  });

  it('leaves out the groups with nothing found', () => {
    expect(searchSections({ ...empty, boards: everything.boards })).toEqual([
      { group: 'boards', options: [expect.objectContaining({ name: 'Produto Exemplo' })] },
    ]);
    expect(searchSections(empty)).toEqual([]);
  });

  it('opens a task in its tab and a board on the board', () => {
    const [taskOption, boardOption] = flatOptions(searchSections(everything));
    expect(taskOption?.href).toBe('/tasks/58877');
    expect(boardOption?.href).toBe('/boards/board-1');
  });

  it('gives projects, clients and people no place to go while they have no screen', () => {
    const others = flatOptions(searchSections(everything)).slice(2);
    expect(others.map((option) => option.href)).toEqual([null, null, null]);
    expect(others.map((option) => (option.group === 'tasks' ? null : option.detail))).toEqual([
      'Cliente Demo Telecom',
      null,
      '@marcio',
    ]);
  });
});

describe('nextChoosable', () => {
  const options = flatOptions(searchSections(everything)); // task, board, then three unchoosable

  it('starts at the first option going down and at the last choosable going up', () => {
    expect(nextChoosable(options, -1, 1)).toBe(0);
    expect(nextChoosable(options, -1, -1)).toBe(1);
  });

  it('skips the options that cannot be chosen and wraps around', () => {
    expect(nextChoosable(options, 1, 1)).toBe(0);
    expect(nextChoosable(options, 0, -1)).toBe(1);
  });

  it('answers -1 when nothing can be chosen', () => {
    expect(nextChoosable(options.slice(2), -1, 1)).toBe(-1);
    expect(nextChoosable([], -1, 1)).toBe(-1);
  });
});
