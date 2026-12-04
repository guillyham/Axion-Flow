import { describe, expect, test } from 'vitest';
import { pastedTaskNumbers, runrunitTaskNumber } from './taskLinks.js';

describe('runrunitTaskNumber', () => {
  test('reads the task number of the Runrun.it addresses found in imported descriptions', () => {
    expect(runrunitTaskNumber('https://runrun.it/pt-BR/tasks/57942')).toBe(57942);
    expect(runrunitTaskNumber('https://secure.runrun.it/pt-BR/tasks/58671')).toBe(58671);
    expect(runrunitTaskNumber('https://secure.runrun.it/pt-BR/tasks/58671#')).toBe(58671);
    expect(runrunitTaskNumber('https://runrun.it/tasks/12?tab=comments')).toBe(12);
  });

  test('anything else is not a Runrun.it task', () => {
    expect(runrunitTaskNumber('https://runrun.it/api/documents/123/download')).toBeNull();
    expect(runrunitTaskNumber('https://evil.example/runrun.it/tasks/1')).toBeNull();
    expect(runrunitTaskNumber('https://runrun.it.evil.example/pt-BR/tasks/1')).toBeNull();
    expect(runrunitTaskNumber('/tasks/1')).toBeNull();
  });
});

describe('pastedTaskNumbers', () => {
  test('a pasted list of task numbers, one per line, with or without #', () => {
    expect(pastedTaskNumbers('#58670\n58671\r\n  #58672  \n')).toEqual([58670, 58671, 58672]);
  });

  test('numbers separated by commas or spaces, and Runrun.it task addresses, count too', () => {
    expect(pastedTaskNumbers('#1, #2 3')).toEqual([1, 2, 3]);
    expect(pastedTaskNumbers('https://runrun.it/pt-BR/tasks/57942\n#5')).toEqual([57942, 5]);
  });

  test('ordinary text is not a list of tasks: the paste stays as it is', () => {
    expect(pastedTaskNumbers('Reunião às 14h')).toBeNull();
    expect(pastedTaskNumbers('#12 Ajustar a tela')).toBeNull();
    expect(pastedTaskNumbers('')).toBeNull();
    // One bare number is more likely a year or an amount than a task.
    expect(pastedTaskNumbers('2026')).toBeNull();
    expect(pastedTaskNumbers('#2026')).toEqual([2026]);
  });
});
