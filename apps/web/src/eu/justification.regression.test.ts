// A day without configured reasons can still be justified with details.
import { expect, test } from 'vitest';
import { canSaveJustification } from './justifications.js';

test('details alone are enough, while an empty justification and Outro without details are refused', () => {
  expect(canSaveJustification(null, 'Atendimento externo')).toBe(true);
  expect(canSaveJustification(null, '   ')).toBe(false);
  expect(canSaveJustification('Outro', '')).toBe(false);
  expect(canSaveJustification('Consulta', '')).toBe(true);
});
