// What each task row in "O que já tem" says about the hours worked and still to do (owner,
// 2026-12-03: "the consumed and remaining need to be very clear").
import type { CapacityTaskLoad } from '@rr/shared';
import i18n from '../i18n/index.js';
import { taskProgressLabel } from './taskProgress.js';

const t = i18n.t.bind(i18n);

/** An open task of 12 h on the sprint's own board, 5 h worked, all of it in the period. */
const halfway: CapacityTaskLoad = {
  number: 1,
  title: 'Tarefa',
  boardName: 'Sprint',
  isOnThisBoard: true,
  hasEstimate: true,
  estimateMinutes: 720,
  isOpen: true,
  isPlanned: false,
  workedMinutes: 300,
  remainingMinutes: 420,
  isOverEstimate: false,
  allocatedMinutes: 720,
  allocatedWorkedMinutes: 300,
  allocatedRemainingMinutes: 420,
};

test('an open task says what is done and what is left of its estimate', () => {
  expect(taskProgressLabel(halfway, 'sprint', t)).toBe('5h feitas · 7h restantes de 12h');
});

test('worked past the estimate says by how much instead of what is left', () => {
  const over = {
    ...halfway,
    workedMinutes: 840,
    remainingMinutes: 0,
    isOverEstimate: true,
    allocatedMinutes: 840,
    allocatedWorkedMinutes: 840,
    allocatedRemainingMinutes: 0,
  };
  expect(taskProgressLabel(over, 'sprint', t)).toBe('14h feitas · 2h acima da estimativa de 12h');
});

test('a task without an estimate says so', () => {
  const ongoing = {
    ...halfway,
    hasEstimate: false,
    estimateMinutes: null,
    workedMinutes: 90,
    remainingMinutes: null,
    allocatedMinutes: 90,
    allocatedWorkedMinutes: 90,
    allocatedRemainingMinutes: 0,
  };
  expect(taskProgressLabel(ongoing, 'sprint', t)).toBe('1h30 feitas · sem estimativa');
});

test('a delivered task says it is delivered, not that nothing is left', () => {
  const delivered = {
    ...halfway,
    estimateMinutes: 300,
    isOpen: false,
    workedMinutes: 240,
    remainingMinutes: 0,
    allocatedMinutes: 240,
    allocatedWorkedMinutes: 240,
    allocatedRemainingMinutes: 0,
  };
  expect(taskProgressLabel(delivered, 'sprint', t)).toBe('4h feitas · entregue');
});

test('in a sprint, time from before the period and another sprint’s share say what counts here', () => {
  const carried = {
    ...halfway,
    estimateMinutes: 600,
    workedMinutes: 180,
    remainingMinutes: 420,
    allocatedMinutes: 480,
    allocatedWorkedMinutes: 60,
    allocatedRemainingMinutes: 420,
  };
  expect(taskProgressLabel(carried, 'sprint', t)).toBe(
    '3h feitas (1h neste sprint) · 7h restantes de 10h',
  );
  const otherSprint = {
    ...halfway,
    isOnThisBoard: false,
    estimateMinutes: 600,
    workedMinutes: 0,
    remainingMinutes: 600,
    allocatedMinutes: 300,
    allocatedWorkedMinutes: 0,
    allocatedRemainingMinutes: 300,
  };
  expect(taskProgressLabel(otherSprint, 'sprint', t)).toBe(
    '0h feitas · 10h restantes de 10h (5h neste sprint)',
  );
});

test('a week task over its estimate says so without a period part', () => {
  const overInWeek = {
    ...halfway,
    workedMinutes: 840,
    remainingMinutes: 0,
    isOverEstimate: true,
    allocatedMinutes: 720,
    allocatedWorkedMinutes: 720,
    allocatedRemainingMinutes: 0,
  };
  expect(taskProgressLabel(overInWeek, 'week', t)).toBe(
    '14h feitas · 2h acima da estimativa de 12h',
  );
});
