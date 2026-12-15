import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEMES, contrastRatio, readThemeColours, type ThemeName } from './contrast.js';

const css = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8');

const TEXT = ['color-text', 'color-text-soft', 'color-text-muted', 'color-link', 'color-urgent'];
const SURFACES = [
  'color-bg',
  'color-surface',
  'color-bar',
  'color-column',
  'color-card',
  'color-popover',
  'color-field',
  'color-hover',
  'color-urgent-card',
  'color-sidebar',
  'color-time-bar',
];

interface Pair {
  fg: string;
  bg: string;
  min: number;
}

const PAIRS: Pair[] = [
  ...TEXT.flatMap((fg) => SURFACES.map((bg) => ({ fg, bg, min: 4.5 }))),
  { fg: 'color-on-primary', bg: 'color-primary', min: 4.5 },
  // Play, on the task screen.
  { fg: 'color-on-primary', bg: 'color-link', min: 4.5 },
  { fg: 'color-on-urgent', bg: 'color-urgent', min: 4.5 },
  // The live-status dots in the top bar.
  ...['color-live', 'color-warning', 'color-text-off'].map((fg) => ({
    fg,
    bg: 'color-bar',
    min: 3,
  })),
  { fg: 'color-stripe', bg: 'color-card', min: 3 },
  // Capacidade's neutral share (types without a colour), on the balance card's surface.
  { fg: 'color-work-other', bg: 'color-column', min: 3 },
  // The top bar (blk-dark.html): the current section link, the bell's unread dot, the avatar.
  { fg: 'color-text', bg: 'color-nav-current', min: 4.5 },
  { fg: 'color-urgent', bg: 'color-bar', min: 3 },
  { fg: 'color-text', bg: 'color-input-edge', min: 4.5 },
  // "Todas / Só as minhas" on the board strip: the chosen option on its pill.
  { fg: 'color-text', bg: 'color-pill', min: 4.5 },
  // The ⚠ alerts' reason dots on their popover, and a task tab's timer dot (tab-dark.html).
  ...['color-urgent', 'color-warning', 'color-blocked'].map((fg) => ({
    fg,
    bg: 'color-popover',
    min: 3,
  })),
  ...['color-live', 'color-warning'].map((fg) => ({ fg, bg: 'color-bg', min: 3 })),
  // Personalizar cards: text on the side panel's surface.
  ...['color-text', 'color-text-muted'].map((fg) => ({ fg, bg: 'color-panel', min: 4.5 })),
  // A person's avatar on a card: initials on that person's colour (board.dc.html).
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ fg: 'color-on-person', bg: `color-person-${n}`, min: 4.5 })),
  // The card's time bar: the running clock, and the warning line "Pausou sozinha" on a card.
  { fg: 'color-live', bg: 'color-time-bar', min: 4.5 },
  { fg: 'color-warning', bg: 'color-card', min: 4.5 },
  // The filter sidebar's active chips.
  { fg: 'color-info-text', bg: 'color-info-tint', min: 4.5 },
  // "esta tarefa" in the task screen's chain panel.
  { fg: 'color-live', bg: 'color-column', min: 4.5 },
  // The task screen: counts on the part tabs, own comment bubbles, Registro icons, avatars.
  { fg: 'color-text-soft', bg: 'color-pill', min: 4.5 },
  { fg: 'color-text', bg: 'color-own-bubble', min: 4.5 },
  { fg: 'color-info-text', bg: 'color-info-tint', min: 4.5 },
  { fg: 'color-danger-text', bg: 'color-danger-tint', min: 4.5 },
  { fg: 'color-type', bg: 'color-column', min: 4.5 },
  // Time (task.dc.html): the running timer pill, Registro's play mark, the bar on its track.
  { fg: 'color-on-live', bg: 'color-live', min: 4.5 },
  { fg: 'color-live', bg: 'color-live-tint', min: 4.5 },
  { fg: 'color-live', bg: 'color-chain-line', min: 3 },
  { fg: 'color-live', bg: 'color-popover', min: 4.5 },
  // File tags: the tag's letters on its kind's colour.
  ...['color-text-soft', 'color-link', 'color-danger-text'].map((bg) => ({
    fg: 'color-bg',
    bg,
    min: 4.5,
  })),
  ...['color-avatar-1', 'color-avatar-2', 'color-avatar-3', 'color-avatar-4'].map((bg) => ({
    fg: 'color-on-avatar',
    bg,
    min: 4.5,
  })),
  // Description text colours on the surfaces a description is shown on, and text on highlights.
  ...['red', 'orange', 'green', 'blue', 'purple', 'gray'].flatMap((name) =>
    ['color-bg', 'color-field', 'color-column'].map((bg) => ({
      fg: `color-rich-${name}`,
      bg,
      min: 4.5,
    })),
  ),
  ...['yellow', 'green', 'blue', 'pink'].map((name) => ({
    fg: 'color-text',
    bg: `color-rich-mark-${name}`,
    min: 4.5,
  })),
  // Gráficos do sprint: the cumulative flow's column bands (the people's colours) on the chart's
  // card. Its lines use the description colours above, already checked on that surface.
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ fg: `color-person-${n}`, bg: 'color-column', min: 3 })),
  ...['color-bg', 'color-bar', 'color-column', 'color-card'].map((bg) => ({
    fg: 'color-focus',
    bg,
    min: 3,
  })),
];

function colour(colours: Record<string, string>, theme: ThemeName, role: string): string {
  const value = colours[role];
  if (value === undefined) throw new Error(`${theme}: --${role} has no hex value`);
  return value;
}

describe('contrastRatio', () => {
  it('follows WCAG 2.1', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 2);
    expect(Math.round(contrastRatio('#777777', '#ffffff') * 100) / 100).toBe(4.48);
  });
});

describe.each(THEMES)('%s theme', (theme) => {
  const colours = readThemeColours(css, theme);

  it('reaches WCAG AA for every text and indicator pair', () => {
    const failures: string[] = [];
    for (const { fg, bg, min } of PAIRS) {
      const ratio = contrastRatio(colour(colours, theme, fg), colour(colours, theme, bg));
      if (ratio < min) {
        failures.push(`${theme}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
      }
    }
    expect(failures).toEqual([]);
  });
});

// WCAG 1.4.11: where a 1px edge is the only thing that separates a control (a text field, a
// select, an outlined button) from what is around it, the edge needs 3:1 against the surfaces the
// control sits on. Checked in light, where fields and buttons are white on white or near-white.
// Dark keeps its prototype edges for now (the input edge is about 1.9:1 there): see the light-mode
// branch report.
const CONTROL_EDGES = ['color-input-edge', 'color-control-edge'];
const CONTROL_SURROUNDINGS = [
  'color-bg',
  'color-surface',
  'color-column',
  'color-card',
  'color-popover',
  'color-panel',
  'color-field',
  'color-sidebar',
  'color-bar',
];

describe('light theme control edges', () => {
  const colours = readThemeColours(css, 'light');

  it.each(CONTROL_EDGES)('draws --%s at 3:1 against every surface a control sits on', (edge) => {
    const failures = CONTROL_SURROUNDINGS.flatMap((surface) => {
      const ratio = contrastRatio(
        colour(colours, 'light', edge),
        colour(colours, 'light', surface),
      );
      return ratio < 3 ? [`--${edge} on --${surface} is ${ratio.toFixed(2)}:1`] : [];
    });
    expect(failures).toEqual([]);
  });
});

describe('readThemeColours', () => {
  it('gives both themes the same roles', () => {
    const dark = Object.keys(readThemeColours(css, 'dark')).sort();
    const light = Object.keys(readThemeColours(css, 'light')).sort();
    expect(light).toEqual(dark);
    expect(dark).toContain('color-text');
  });
});
