// Regression: the new-task form's Quadro listed locked boards, and Salvar then failed with an
// English server message.
import { describe, expect, test } from 'vitest';
import { ApiError } from '../api.js';
import { boardsForNewTask, isClosedBoard, newTaskErrorText } from './newTaskBoards.js';

const board = (id: string, name: string, acceptsNewTasks = true) => ({ id, name, acceptsNewTasks });

describe('boardsForNewTask', () => {
  test('leaves out the boards that take no new tasks, and lists the newest sprint first', () => {
    const boards = [
      board('a', 'Sprint 149'),
      board('b', 'Sprint 150', false),
      board('c', 'Sprint 151'),
    ];
    expect(boardsForNewTask(boards).map((offered) => offered.name)).toEqual([
      'Sprint 151',
      'Sprint 149',
    ]);
  });
});

describe('isClosedBoard', () => {
  test('is true only for a known board that takes no new tasks', () => {
    const boards = [board('open', 'Aberto'), board('locked', 'Bloqueado', false)];
    expect(isClosedBoard(boards, 'locked')).toBe(true);
    expect(isClosedBoard(boards, 'open')).toBe(false);
    expect(isClosedBoard(boards, 'not-loaded-yet')).toBe(false);
    expect(isClosedBoard(boards, null)).toBe(false);
  });
});

describe('newTaskErrorText', () => {
  const t = ((key: string, values?: { message?: string }) =>
    values?.message ? `${key}: ${values.message}` : key) as never;

  test('a locked board or team gets its own sentence', () => {
    expect(newTaskErrorText(t, new ApiError(422, 'board_locked', 'This board is locked'))).toBe(
      'task.createRefused.board_locked',
    );
    expect(newTaskErrorText(t, new ApiError(422, 'team_locked', 'locked'))).toBe(
      'task.createRefused.team_locked',
    );
  });

  test('anything else shows the message', () => {
    expect(newTaskErrorText(t, new Error('rede fora'))).toBe('task.createFailed: rede fora');
  });
});
