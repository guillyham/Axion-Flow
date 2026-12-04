// The logo's SVG files repeat the paths in logoPaths.ts (a static file cannot import them). These keep
// every copy drawing the same shape, so a change to the logo cannot leave a stale favicon behind.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MARK_LETTERS_PATH,
  MARK_BAR_PATH,
  WORDMARK_AXION_PATH,
  WORDMARK_FLOW_PATH,
} from './logoPaths.js';

const publicFolder = new URL('../../public/', import.meta.url);
const designFolder = new URL(
  '../../../../docs/design/2026-11-29-axion-flow-logo/',
  import.meta.url,
);

function read(folder: URL, name: string): string {
  return readFileSync(fileURLToPath(new URL(name, folder)), 'utf8');
}

describe('the Axion Flow logo files', () => {
  it('draws the favicon with the mark’s two paths', () => {
    const favicon = read(publicFolder, 'favicon.svg');
    expect(favicon).toContain(`d="${MARK_LETTERS_PATH}"`);
    expect(favicon).toContain(`d="${MARK_BAR_PATH}"`);
  });

  it('switches the favicon to light strokes on a dark browser', () => {
    expect(read(publicFolder, 'favicon.svg')).toContain('prefers-color-scheme:dark');
  });

  it('draws every mark, wordmark and logo file in the design folder from the same paths', () => {
    const files = readdirSync(fileURLToPath(designFolder)).filter((name) =>
      /^axion-flow-(mark|wordmark|logo)-.+\.svg$/.test(name),
    );
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const name of files) {
      const svg = read(designFolder, name);
      if (!name.includes('wordmark')) {
        expect(svg, name).toContain(`d="${MARK_LETTERS_PATH}"`);
        expect(svg, name).toContain(`d="${MARK_BAR_PATH}"`);
      }
      if (!name.includes('-mark-')) {
        expect(svg, name).toContain(`d="${WORDMARK_AXION_PATH}"`);
        expect(svg, name).toContain(`d="${WORDMARK_FLOW_PATH}"`);
      }
    }
  });
});
