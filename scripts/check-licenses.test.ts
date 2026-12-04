// Policy evaluates alternatives and combined grants rather than rejecting any GPL substring.
import { expect, test } from 'vitest';
import { permitsLicense } from './check-licenses.js';
test('accepts approved license families and a permitted dual-license option', () => {
  for (const expression of [
    'MIT',
    'MIT-0',
    'MIT/X11',
    '0BSD',
    'BSD-3-Clause',
    'Apache-2.0',
    'ISC',
    'CC0-1.0',
    'PostgreSQL',
    '(MIT OR GPL-3.0-or-later)',
    'MIT AND ISC AND BSD-3-Clause',
  ])
    expect(permitsLicense(expression)).toBe(true);
});
test('rejects missing, unlisted and jointly required restricted licenses', () => {
  for (const expression of [
    'Unknown',
    'MPL-2.0',
    'BlueOak-1.0.0',
    'Unlicense',
    'MIT AND Zlib',
    'SSPL-1.0',
    'GPL-3.0-only',
    'MIT OR',
    '(MIT',
  ])
    expect(permitsLicense(expression)).toBe(false);
});
