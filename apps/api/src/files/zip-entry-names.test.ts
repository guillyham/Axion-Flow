// The names files get inside a downloaded .zip: one per file, in the same order, never the same
// twice (Windows and macOS do not tell capitals apart), and never a path.
import { zipEntryNames } from './zip-entry-names.js';

describe('zipEntryNames', () => {
  test('keeps names that are already safe and unique', () => {
    expect(zipEntryNames(['plano.txt', 'ata da reunião.pdf'])).toEqual([
      'plano.txt',
      'ata da reunião.pdf',
    ]);
  });

  test('numbers a repeated name before its extension, the first keeping it as it is', () => {
    expect(zipEntryNames(['relatorio.pdf', 'relatorio.pdf', 'RELATORIO.pdf', 'leia-me'])).toEqual([
      'relatorio.pdf',
      'relatorio (2).pdf',
      'RELATORIO (3).pdf',
      'leia-me',
    ]);
  });

  test('skips a number another file already has', () => {
    expect(zipEntryNames(['nota (2).txt', 'nota.txt', 'nota.txt'])).toEqual([
      'nota (2).txt',
      'nota.txt',
      'nota (3).txt',
    ]);
  });

  test('turns path and reserved characters into underscores', () => {
    expect(zipEntryNames(['../../etc/passwd', 'C:\\temp\\a.txt', 'por que?*.txt'])).toEqual([
      '.._.._etc_passwd',
      'C__temp_a.txt',
      'por que__.txt',
    ]);
  });

  test('names a file that has nothing left, or only dots, "arquivo"', () => {
    expect(zipEntryNames(['..', '.', '   ', ''])).toEqual([
      'arquivo',
      'arquivo (2)',
      'arquivo (3)',
      'arquivo (4)',
    ]);
  });

  test('keeps Windows from refusing a name: no device names, no dot or space at the end', () => {
    expect(zipEntryNames(['CON', 'nul.txt', 'fim. ', 'console.log'])).toEqual([
      '_CON',
      '_nul.txt',
      'fim',
      'console.log',
    ]);
  });

  test('stays within 255 characters, also with a number added', () => {
    const long = `${'a'.repeat(300)}.txt`;

    const [first, second] = zipEntryNames([long, long]);

    expect([...first!]).toHaveLength(255);
    expect(first!.endsWith('.txt')).toBe(true);
    expect([...second!]).toHaveLength(255);
    expect(second!.endsWith(' (2).txt')).toBe(true);
  });
});
