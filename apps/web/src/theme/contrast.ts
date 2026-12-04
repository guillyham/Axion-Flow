/*
 * WCAG 2.1 contrast helpers for the theme tokens in styles/tokens.css. The unit tests check every
 * text and indicator pair with them, and the browser check (e2e) reuses contrastRatio.
 */

export type ThemeName = 'dark' | 'light';
export const THEMES: readonly ThemeName[] = ['dark', 'light'];

const HEX = /^#([0-9a-f]{6})$/i;

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rrggbb` colour: 0 for black, 1 for white. */
export function luminance(hex: string): number {
  const match = HEX.exec(hex);
  if (!match) throw new Error(`not a #rrggbb colour: ${hex}`);
  const n = Number.parseInt(match[1] as string, 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** Contrast ratio between two `#rrggbb` colours, from 1 to 21. */
export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

interface Block {
  selectors: string[];
  declarations: Map<string, string>;
}

function parseBlocks(css: string): Block[] {
  const blocks: Block[] = [];
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] as string)
      .split(',')
      .map((s) => s.trim().replace(/"/g, "'"))
      .filter(Boolean);
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] as string).split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      const name = declaration.slice(0, colon).trim();
      if (name.startsWith('--'))
        declarations.set(name.slice(2), declaration.slice(colon + 1).trim());
    }
    blocks.push({ selectors, declarations });
  }
  return blocks;
}

/**
 * The colour roles one theme defines: the plain `:root` block (shared tokens) plus the block for
 * `:root[data-theme='<theme>']`. Keys are role names without `--`; values are resolved `#rrggbb`.
 * Values that are not plain hex after resolving `var()` (color-mix, rgba shadows) are left out.
 */
export function readThemeColours(css: string, theme: ThemeName): Record<string, string> {
  const themeSelector = `:root[data-theme='${theme}']`;
  const raw = new Map<string, string>();
  const blocks = parseBlocks(css);
  const shared = blocks.filter((b) => b.selectors.length === 1 && b.selectors[0] === ':root');
  const own = blocks.filter((b) => b.selectors.includes(themeSelector));
  for (const block of [...shared, ...own]) {
    for (const [name, value] of block.declarations) raw.set(name, value);
  }

  const resolve = (name: string, seen: Set<string>): string | undefined => {
    const value = raw.get(name);
    if (value === undefined || seen.has(name)) return undefined;
    const ref = /^var\(\s*--([\w-]+)\s*\)$/.exec(value);
    if (ref) return resolve(ref[1] as string, new Set([...seen, name]));
    return HEX.test(value) ? value.toLowerCase() : undefined;
  };

  const colours: Record<string, string> = {};
  for (const name of raw.keys()) {
    const value = resolve(name, new Set());
    if (value !== undefined) colours[name] = value;
  }
  return colours;
}
