import { describe, expect, it } from 'vitest';
import { freeProfileName } from './profileNames.js';

describe('freeProfileName', () => {
  it('keeps the name when no profile has it', () => {
    expect(freeProfileName('Novo perfil', ['Gestor', 'Membro'])).toBe('Novo perfil');
  });

  it('adds the first free number when it is taken, in any letter case', () => {
    expect(freeProfileName('Novo perfil', ['novo PERFIL', 'Novo perfil 2'])).toBe('Novo perfil 3');
  });
});
