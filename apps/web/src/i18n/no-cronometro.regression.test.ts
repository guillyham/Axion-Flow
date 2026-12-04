// Regression: the user asked that the app never say "cronômetro" (Eu › Tempo labelled each timer
// line "cronômetro", the stage menu said "Cronômetro ligado", the play button "Iniciar o
// cronômetro"). Work is started and paused; the Registro says so (task/logSentences.ts).
import { describe, expect, test } from 'vitest';
import i18n from './index.js';
import ptBR from './pt-BR.json';

/** Every string in a translation file, with its key. */
function allStrings(tree: object, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]): [string, string][] => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') return [[path, value]];
    return allStrings(value as object, path);
  });
}

describe('pt-BR', () => {
  test('no string says "cronômetro"', () => {
    const saying = allStrings(ptBR).filter(([, text]) => /cronômetro/i.test(text));

    expect(saying).toEqual([]);
  });

  test('Eu › Tempo labels timer time "play" and manual time "ajuste manual"', () => {
    expect(i18n.t('eu.time.timer')).toBe('play');
    expect(i18n.t('eu.time.timerRunning')).toBe('play · em andamento');
    expect(i18n.t('eu.time.manual')).toBe('ajuste manual');
  });
});
