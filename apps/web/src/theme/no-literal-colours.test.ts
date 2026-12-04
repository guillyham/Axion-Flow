import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// §25: colours are theme tokens, never literal values. Only tokens.css may hold them.
const SRC = fileURLToPath(new URL('..', import.meta.url));
const LITERAL = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

describe('no literal colours', () => {
  it('keeps colour values in styles/tokens.css only', () => {
    const offenders = files(SRC)
      .map((path) => relative(SRC, path).split(sep).join('/'))
      .filter((path) => path !== 'styles/tokens.css' && !/\.test\./.test(path))
      .flatMap((path) =>
        readFileSync(join(SRC, path), 'utf8')
          .split('\n')
          .flatMap((line, i) => (LITERAL.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : [])),
      );
    expect(offenders).toEqual([]);
  });
});
