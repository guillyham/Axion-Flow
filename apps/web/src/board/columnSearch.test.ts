import type { TaskResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { matchingTasks } from './columnSearch.js';

function task(number: number, title: string): TaskResponse {
  return { number, title } as TaskResponse;
}

const tasks = [task(64173, 'Análise sobre APIs'), task(64150, 'Segunda via de boleto')];

describe('matchingTasks', () => {
  it('keeps every task for an empty or blank search', () => {
    expect(matchingTasks(tasks, '')).toBe(tasks);
    expect(matchingTasks(tasks, '   ')).toBe(tasks);
  });

  it('finds words of the title, ignoring case and accents', () => {
    expect(matchingTasks(tasks, 'analise').map((t) => t.number)).toEqual([64173]);
    expect(matchingTasks(tasks, 'BOLETO').map((t) => t.number)).toEqual([64150]);
  });

  it('finds a task by its number, with or without #', () => {
    expect(matchingTasks(tasks, '#6415').map((t) => t.number)).toEqual([64150]);
    expect(matchingTasks(tasks, '64173').map((t) => t.number)).toEqual([64173]);
  });

  it('needs every word to match', () => {
    expect(matchingTasks(tasks, 'via boleto').map((t) => t.number)).toEqual([64150]);
    expect(matchingTasks(tasks, 'via apis')).toEqual([]);
  });
});
