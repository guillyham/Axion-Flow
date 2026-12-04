import { describe, expect, it } from 'vitest';
import { fileTag, fileTagKind } from './FileTag.js';

describe('fileTag', () => {
  it('shows the extension, or ARQ without one', () => {
    expect(fileTag('print.png')).toBe('PNG');
    expect(fileTag('LEIAME')).toBe('ARQ');
  });
});

describe('fileTagKind', () => {
  it('colours images blue and PDFs red, as the prototype does, and the rest plain', () => {
    expect(fileTagKind('print-cadastro.PNG')).toBe('image');
    expect(fileTagKind('foto.jpeg')).toBe('image');
    expect(fileTagKind('relatorio.pdf')).toBe('pdf');
    expect(fileTagKind('tarefa.sql')).toBe('other');
    expect(fileTagKind('LEIAME')).toBe('other');
  });
});
