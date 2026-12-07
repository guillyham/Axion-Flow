// The login screen's image (public/login-background.svg). The owner asked (2026-12-07) for it in
// black and white, and for the large faint mark to be redrawn as they sketched it: thin straight
// lines, the right leg longer than the left, a short flag up from the apex and a crossbar reaching
// past both legs. These keep a later edit from bringing the colour or the old thick strokes back.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const svg = readFileSync(
  fileURLToPath(new URL('../../public/login-background.svg', import.meta.url)),
  'utf8',
);

interface Point {
  x: number;
  y: number;
}

interface Segment {
  from: Point;
  to: Point;
}

function attribute(element: string, name: string): string {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(element);
  if (!match?.[1]) throw new Error(`no ${name} in ${element}`);
  return match[1];
}

/** The `<line>`s inside `<g id="mark">`, which draws the mark. */
function markLines(): Map<string, Segment> {
  const group = /<g id="mark"[\s\S]*?<\/g>/.exec(svg)?.[0] ?? '';
  const lines = new Map<string, Segment>();
  for (const element of group.match(/<line\b[^>]*>/g) ?? []) {
    lines.set(attribute(element, 'id'), {
      from: { x: Number(attribute(element, 'x1')), y: Number(attribute(element, 'y1')) },
      to: { x: Number(attribute(element, 'x2')), y: Number(attribute(element, 'y2')) },
    });
  }
  return lines;
}

function markLine(lines: Map<string, Segment>, id: string): Segment {
  const line = lines.get(id);
  if (!line) throw new Error(`the mark has no line ${id}`);
  return line;
}

function length(segment: Segment): number {
  return Math.hypot(segment.to.x - segment.from.x, segment.to.y - segment.from.y);
}

/** Whether two segments cross somewhere strictly inside both. */
function crosses(first: Segment, second: Segment): boolean {
  const side = (segment: Segment, point: Point) =>
    Math.sign(
      (segment.to.x - segment.from.x) * (point.y - segment.from.y) -
        (segment.to.y - segment.from.y) * (point.x - segment.from.x),
    );
  return (
    side(first, second.from) !== side(first, second.to) &&
    side(second, first.from) !== side(second, first.to)
  );
}

describe('the login background', () => {
  it('is black and white: every colour in it is a grey', () => {
    const colours = svg.match(/#[0-9a-f]{3,6}\b/gi) ?? [];
    expect(colours.length).toBeGreaterThan(0);
    for (const colour of colours) {
      const digits = colour.slice(1);
      const channels =
        digits.length === 3
          ? [...digits]
          : [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)];
      expect(new Set(channels.map((channel) => channel.toLowerCase())).size, colour).toBe(1);
    }
    expect(svg).not.toMatch(/rgb|hsl/i);
  });

  it('draws the mark with straight lines of a firm weight, not the old broad rounded strokes', () => {
    // The owner asked for thicker lines (2026-12-07) after the first 3-unit ones; the old mark's
    // strokes were 36 units wide with round ends.
    const group = /<g id="mark"[^>]*>/.exec(svg)?.[0] ?? '';
    const strokeWidth = Number(attribute(group, 'stroke-width'));
    expect(strokeWidth).toBeGreaterThanOrEqual(6);
    expect(strokeWidth).toBeLessThanOrEqual(14);
    expect(group).not.toContain('round');
    expect([...markLines().keys()].sort()).toEqual(['crossbar', 'flag', 'left-leg', 'right-leg']);
  });

  it('draws the mark as sketched: long right leg, flag up from the apex, crossbar past both legs', () => {
    const lines = markLines();
    const leftLeg = markLine(lines, 'left-leg');
    const rightLeg = markLine(lines, 'right-leg');
    const flag = markLine(lines, 'flag');
    const crossbar = markLine(lines, 'crossbar');
    // Both legs and the flag start at the apex.
    expect(rightLeg.from).toEqual(leftLeg.from);
    expect(flag.from).toEqual(leftLeg.from);
    // The left leg goes down to the left; the right leg nearly straight down, and further.
    expect(leftLeg.to.x).toBeLessThan(leftLeg.from.x);
    expect(rightLeg.to.x).toBeGreaterThan(rightLeg.from.x);
    expect(rightLeg.to.x - rightLeg.from.x).toBeLessThan((rightLeg.to.y - rightLeg.from.y) / 3);
    expect(length(rightLeg)).toBeGreaterThan(length(leftLeg) * 1.2);
    // The flag is short and rises to the right.
    expect(flag.to.x).toBeGreaterThan(flag.from.x);
    expect(flag.to.y).toBeLessThan(flag.from.y);
    expect(length(flag)).toBeLessThan(length(leftLeg) / 2);
    // The crossbar rises to the right and crosses both legs, sticking out on each side.
    expect(crossbar.to.y).toBeLessThan(crossbar.from.y);
    expect(crosses(crossbar, leftLeg)).toBe(true);
    expect(crosses(crossbar, rightLeg)).toBe(true);
    expect(crossbar.from.x).toBeLessThan(leftLeg.to.x);
    expect(crossbar.to.x).toBeGreaterThan(rightLeg.to.x);
  });

  it('is lit softly from the bottom right, where the old violet glow was, with no light beams', () => {
    const light = /<radialGradient id="source-light"[^>]*>/.exec(svg)?.[0] ?? '';
    // The image is 1600 × 1000: the light sits in its lower-right corner.
    expect(Number(attribute(light, 'cx'))).toBeGreaterThan(1200);
    expect(Number(attribute(light, 'cy'))).toBeGreaterThan(750);
    // The owner turned down beams fanning from the light (2026-12-07): the look stays plain.
    expect(svg).not.toMatch(/<polygon/);
  });
});
