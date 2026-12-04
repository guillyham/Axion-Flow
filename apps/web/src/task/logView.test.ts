import { describe, expect, it } from 'vitest';
import { logViewKey, parseLogView } from './logView.js';

describe('Registro view (Lista / Árvore)', () => {
  // Regression: Registro opened as Lista; the user wants Árvore unless the person chose Lista.
  it('starts as the tree when nothing is kept', () => {
    expect(parseLogView(null)).toBe('tree');
  });

  it('keeps the chosen view', () => {
    expect(parseLogView('tree')).toBe('tree');
    expect(parseLogView('list')).toBe('list');
  });

  it('starts as the tree when what is kept is not a view', () => {
    expect(parseLogView('graph')).toBe('tree');
  });

  it('keeps one choice per person in this browser', () => {
    expect(logViewKey('u1')).not.toBe(logViewKey('u2'));
  });
});
