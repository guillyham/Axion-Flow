import type { StageTimeBehaviour } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import { stageOnNewBoard } from './boardMove.js';

const stage = (
  id: string,
  name: string,
  isFixed = false,
  timeBehaviour: StageTimeBehaviour = 'counting',
) => ({ id, name, isFixed, timeBehaviour });

/** A sprint board as Runrun.it companies set them up: Backlog, then the work columns. */
const sprint162 = [
  stage('backlog-162', 'Backlog', true),
  stage('doing-162', 'Em andamento'),
  stage('review-162', 'Revisão'),
];

describe('the stage a task lands in when its board changes', () => {
  test('a stage with the same name as the task’s current one, so the work keeps its place', () => {
    expect(stageOnNewBoard('Revisão', sprint162)).toBe('review-162');
  });

  test('names match without minding case or accents', () => {
    expect(stageOnNewBoard('REVISAO', sprint162)).toBe('review-162');
  });

  test('the Backlog when the new board has no stage of that name', () => {
    expect(stageOnNewBoard('Homologação', sprint162)).toBe('backlog-162');
  });

  test('the renamed Backlog when the new board has no stage of that name', () => {
    const renamed = [stage('entrada', 'Entrada', true), stage('doing', 'Em andamento')];
    expect(stageOnNewBoard('Homologação', renamed)).toBe('entrada');
  });

  test('the first open stage when the board has no Backlog', () => {
    expect(stageOnNewBoard('Homologação', [stage('a', 'A fazer'), stage('b', 'Feito')])).toBe('a');
  });

  test('never a done stage, even one listed first', () => {
    const doneFirst = [stage('done', 'Entregue', false, 'done'), stage('a', 'A fazer')];
    expect(stageOnNewBoard('Homologação', doneFirst)).toBe('a');
  });

  test('nothing for a board without stages', () => {
    expect(stageOnNewBoard('Revisão', [])).toBeNull();
  });
});
