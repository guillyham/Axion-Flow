// Which open modal dialog is on top, so the mini windows can sit over it and stay usable
// (owner, 2026-12-03: "Mover para mini janela" from a task opened over Capacidade).
import { nextModalOrder } from './miniWindowsLayer.js';

test('a dialog opened after the others is on top', () => {
  expect(nextModalOrder(['capacity'], ['capacity', 'task window'])).toEqual([
    'capacity',
    'task window',
  ]);
});

test('closing the top dialog leaves the one under it on top, whatever the page order', () => {
  // The task window comes first in the page, but it opened last.
  expect(nextModalOrder(['capacity', 'task window'], ['capacity'])).toEqual(['capacity']);
  expect(nextModalOrder(['capacity', 'task window'], ['task window', 'capacity'])).toEqual([
    'capacity',
    'task window',
  ]);
});

test('with no modal dialog open there is nothing to sit over', () => {
  expect(nextModalOrder(['capacity'], [])).toEqual([]);
});
