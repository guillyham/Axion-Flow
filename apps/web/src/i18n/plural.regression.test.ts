// Regression (plan W6): an empty column read "0 tarefa". pt-BR plural rules (CLDR) put 0 in the
// "one" category with 1, so every counted string needs its own `_zero` form.
import { describe, expect, it } from 'vitest';
import i18n from './index.js';
import ptBR from './pt-BR.json';

/** The keys of every string that has plural forms, as dotted paths without the `_one` suffix. */
function pluralKeys(tree: object, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    if (typeof value === 'object' && value !== null) return pluralKeys(value, `${prefix}${key}.`);
    return key.endsWith('_one') ? [`${prefix}${key.slice(0, -'_one'.length)}`] : [];
  });
}

describe('pt-BR plurals', () => {
  it('counts an empty column as "0 tarefas"', () => {
    expect(i18n.t('board.count', { count: 0 })).toBe('0 tarefas');
    expect(i18n.t('board.count', { count: 1 })).toBe('1 tarefa');
    expect(i18n.t('board.count', { count: 2 })).toBe('2 tarefas');
  });

  it('gives every counted string a zero form that is not the singular', () => {
    const keys = pluralKeys(ptBR);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(i18n.t(key, { count: 0 }), key).not.toBe(i18n.t(key, { count: 1 }).replace('1', '0'));
    }
  });
});
