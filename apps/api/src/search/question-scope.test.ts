// Status words ("entregues", "em aberto") and periods ("em novembro", "semana passada") narrow a
// history question's tasks and never become words to search for.
import { expect, test } from 'vitest';
import { readPeriod, readStatus } from './question-scope.js';

// Wednesday 3 December 2026, in the company's time zone.
const today = '2026-12-03';

test('status words: delivered, open, in progress and late tasks', () => {
  expect(readStatus('quais tarefas entregues de nfse')).toMatchObject({
    status: 'delivered',
    rest: 'quais tarefas de nfse',
    namingText: 'entregues',
  });
  expect(readStatus('o que está em aberto no lote').status).toBe('open');
  expect(readStatus('tarefas em andamento').status).toBe('in_progress');
  expect(readStatus('quais estão atrasadas?').status).toBe('late');
  // "quando foi entregue" asks about one delivery; it does not filter by status.
  expect(readStatus('quando foi entregue o login').status).toBeNull();
});

test('a month, with or without its year, is the latest such month up to today', () => {
  expect(readPeriod('o que foi entregue em novembro', today)).toMatchObject({
    period: { from: '2026-11-01', to: '2026-11-30' },
    rest: 'o que foi entregue',
  });
  expect(readPeriod('melhorias de dezembro', today).period).toEqual({
    from: '2026-12-01',
    to: '2026-12-31',
  });
  expect(readPeriod('tarefas de março de 2025', today).period).toEqual({
    from: '2025-03-01',
    to: '2025-03-31',
  });
  // A later month than now means last year's.
  expect(readPeriod('tarefas em fevereiro', today).period).toEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  });
});

test('relative periods: today, yesterday, this and last week, month and year, last N days', () => {
  expect(readPeriod('o que entrou hoje', today).period).toEqual({ from: today, to: today });
  expect(readPeriod('ontem', today).period).toEqual({ from: '2026-12-02', to: '2026-12-02' });
  expect(readPeriod('nesta semana', today).period).toEqual({
    from: '2026-11-30',
    to: '2026-12-06',
  });
  expect(readPeriod('semana passada', today).period).toEqual({
    from: '2026-11-23',
    to: '2026-11-29',
  });
  expect(readPeriod('este mês', today).period).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(readPeriod('mês passado', today).period).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  expect(readPeriod('ano passado', today).period).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  expect(readPeriod('em 2025', today)).toMatchObject({
    period: { from: '2025-01-01', to: '2025-12-31' },
    rest: '',
  });
  expect(readPeriod('nos últimos 7 dias', today).period).toEqual({
    from: '2026-11-27',
    to: '2026-12-03',
  });
});

test('a bare number is not a year, so "tarefa 2025" still means task #2025', () => {
  expect(readPeriod('tarefa 2025', today).period).toBeNull();
  expect(readPeriod('quais tarefas de nfse', today)).toMatchObject({
    period: null,
    rest: 'quais tarefas de nfse',
  });
});
