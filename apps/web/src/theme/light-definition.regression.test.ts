// Regression: the light theme read as flat and muddy (user, 2026-11-29: "still bad"). On Quadros the
// board cards were mid-grey blocks on a near-identical grey page with no border or shadow, and the
// tab strip was grey on grey. Light mode is now a surface ladder:
// - a cool grey page;
// - raised surfaces (cards, columns, tabs, panels, menus, modals) in white or near-white;
// - a visible cool grey edge round what is raised, and a soft layered shadow scale under it:
//   --shadow-1 for cards, --shadow-2 for menus and popovers, --shadow-3 for modals.
// Earlier (same file): white cards sat on a white page with outlines barely darker than the cards.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, luminance, readThemeColours } from './contrast.js';

const css = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8');
const light = readThemeColours(css, 'light');

function colour(role: string): string {
  const value = light[role];
  if (value === undefined) throw new Error(`light theme has no ${role}`);
  return value;
}

/** The text of one theme's block, to read the shadow tokens (rgba, not plain colours). */
function themeBlock(theme: 'dark' | 'light'): string {
  const start = css.indexOf(`:root[data-theme='${theme}']`);
  return css.slice(start, css.indexOf('\n}', start));
}

function shadow(theme: 'dark' | 'light', token: string): string {
  return new RegExp(`${token}:([^;]+);`).exec(themeBlock(theme))?.[1]?.trim() ?? '';
}

/** How much lighter `surface` is than `under`, as a contrast ratio; below 1 when it is darker. */
function lift(surface: string, under: string): number {
  const ratio = contrastRatio(colour(surface), colour(under));
  if (luminance(colour(surface)) >= luminance(colour(under))) return ratio;
  return 1 / ratio;
}

describe('light theme surface ladder', () => {
  it.each([
    'color-column',
    'color-card',
    'color-popover',
    'color-panel',
    'color-surface',
    'color-field',
    'color-bar',
    'color-sidebar',
  ])('draws %s clearly lighter than the page', (surface) => {
    expect(lift(surface, 'color-bg')).toBeGreaterThanOrEqual(1.08);
  });

  it.each(['color-card', 'color-popover', 'color-panel', 'color-surface', 'color-field'])(
    'makes %s white',
    (surface) => {
      expect(colour(surface)).toBe('#ffffff');
    },
  );

  it('keeps cards at least as light as the column they sit on', () => {
    expect(lift('color-card', 'color-column')).toBeGreaterThanOrEqual(1.04);
  });

  it.each([
    ['color-edge', 'color-bg'],
    ['color-card-edge', 'color-card'],
    ['color-column-edge', 'color-column'],
    ['color-popover-edge', 'color-popover'],
    ['color-divider', 'color-card'],
  ])('makes %s stand out from %s', (edge, surface) => {
    expect(contrastRatio(colour(edge), colour(surface))).toBeGreaterThanOrEqual(1.3);
  });

  it('darkens the edge on hover', () => {
    expect(contrastRatio(colour('color-edge-hover'), colour('color-bg'))).toBeGreaterThan(
      contrastRatio(colour('color-edge'), colour('color-bg')),
    );
  });

  it.each(['--shadow-1', '--shadow-1-hover', '--shadow-2', '--shadow-3'])(
    'gives %s a visible, layered shadow',
    (token) => {
      const layers = shadow('light', token).match(/rgba\(/g) ?? [];
      expect(layers.length).toBeGreaterThanOrEqual(2);
    },
  );

  it('rings raised surfaces with the edge colour', () => {
    expect(shadow('light', '--ring-raised')).toContain('var(--color-edge)');
    expect(shadow('light', '--ring-raised-hover')).toContain('var(--color-edge-hover)');
  });
});

describe('dark theme keeps its look', () => {
  it('draws no shadow or ring under cards: their tint already lifts them', () => {
    expect(shadow('dark', '--shadow-1')).toBe('0 0 0 transparent');
    expect(shadow('dark', '--ring-raised')).toBe('0 0 0 transparent');
  });

  it('keeps the popover shadow for menus and modals', () => {
    expect(shadow('dark', '--shadow-2')).toBe('0 16px 40px rgba(0, 0, 0, 0.5)');
    expect(shadow('dark', '--shadow-3')).toBe('0 16px 40px rgba(0, 0, 0, 0.5)');
  });
});
