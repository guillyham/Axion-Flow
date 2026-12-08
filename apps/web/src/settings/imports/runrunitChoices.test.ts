// What Configurações › Importar › Runrun.it lets a person switch on: a stage brings the stages it
// needs with it, unless an earlier run imported them, and a needed stage cannot be switched off.
import { describe, expect, it } from 'vitest';
import { RUNRUNIT_GROUPS, boardSelectorsOf, neededBy, switchStage } from './runrunitChoices.js';

const nothingImported = {};

describe('switching a stage on', () => {
  it('brings what it needs, and what that needs, in the order the stages run', () => {
    const { chosen, added } = switchStage([], 'tasks', true, nothingImported);

    expect(chosen).toEqual(['users', 'clients', 'projects', 'task-types', 'boards', 'tasks']);
    expect(added).toEqual(['users', 'clients', 'projects', 'task-types', 'boards']);
  });

  it('brings nothing an earlier run imported already', () => {
    const imported = { users: 12, clients: 3, projects: 5, 'task-types': 8, boards: 2 };

    const { chosen, added } = switchStage([], 'tasks', true, imported);

    expect(chosen).toEqual(['tasks']);
    expect(added).toEqual([]);
  });

  it('switching off takes only that stage away', () => {
    const { chosen, added } = switchStage(['users', 'teams'], 'teams', false, nothingImported);

    expect(chosen).toEqual(['users']);
    expect(added).toEqual([]);
  });
});

describe('a stage another one needs', () => {
  it('names the chosen stages that need it', () => {
    expect(neededBy(['users', 'teams', 'comments', 'tasks'], 'users', nothingImported)).toEqual([
      'teams',
      'tasks',
      'comments',
    ]);
  });

  it('is free once an earlier run imported it', () => {
    expect(neededBy(['users', 'teams'], 'users', { users: 4 })).toEqual([]);
  });
});

describe('the groups', () => {
  it('hold every stage once', () => {
    const stages = RUNRUNIT_GROUPS.flatMap((group) => group.stages);
    expect(new Set(stages).size).toBe(10);
    expect(stages).toHaveLength(10);
  });
});

describe('the board selectors', () => {
  it('are separated by commas, since names have spaces', () => {
    expect(boardSelectorsOf(' Sprint 150..161, 576515 ,, Projeto X ')).toEqual([
      'Sprint 150..161',
      '576515',
      'Projeto X',
    ]);
  });
});
