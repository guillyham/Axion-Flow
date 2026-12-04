// The browser half of §25's contrast rule: every text and icon colour the page really draws must
// reach WCAG AA (4.5:1 for text, 3:1 for icons and large text) in both themes. The unit test
// (src/theme/contrast.test.ts) checks the token pairs; this checks what the CSS actually paints,
// including alpha colours (color-mix tints) blended over the backgrounds under them.
//
// The page script only collects colours: for every visible element with its own text, every text
// field, and every <svg>, the drawn colour and the background it sits on, both flattened to opaque
// #rrggbb. The ratio is computed here with the same contrastRatio the unit test uses, so there is
// one formula.
import type { Page } from '@playwright/test';
import { contrastRatio } from '../../src/theme/contrast.js';

interface Sample {
  kind: 'text' | 'icon';
  label: string;
  fg: string;
  bg: string;
  /** WCAG large text: at least 18pt (24px), or 14pt (18.66px) bold. */
  large: boolean;
}

/** Everything under AA, as `"<ratio> <text|icon> <label> (<fg> on <bg>)"`; `[]` when all pass. */
export async function lowContrast(page: Page): Promise<string[]> {
  const samples = await page.evaluate(collectSamples);
  const failures: string[] = [];
  for (const s of samples) {
    const ratio = contrastRatio(s.fg, s.bg);
    const needed = s.kind === 'icon' || s.large ? 3 : 4.5;
    if (ratio < needed) {
      failures.push(`${ratio.toFixed(2)} ${s.kind} ${s.label} (${s.fg} on ${s.bg})`);
    }
  }
  return failures;
}

// Runs in the page: must not use anything from this module's scope.
function collectSamples(): Sample[] {
  type Rgba = [number, number, number, number];

  const parse = (value: string): Rgba | null => {
    // Chromium gives rgb()/rgba() for plain colours and color(srgb r g b / a) for color-mix().
    let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
      value,
    );
    if (m) {
      const a = m[4] === undefined ? 1 : alpha(m[4]);
      return [Number(m[1]), Number(m[2]), Number(m[3]), a];
    }
    m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(
      value,
    );
    if (m) {
      const a = m[4] === undefined ? 1 : alpha(m[4]);
      return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, a];
    }
    return null;
  };
  function alpha(v: string): number {
    return v.endsWith('%') ? Number(v.slice(0, -1)) / 100 : Number(v);
  }

  const over = (top: Rgba, under: Rgba): Rgba => {
    const a = top[3];
    return [
      top[0] * a + under[0] * (1 - a),
      top[1] * a + under[1] * (1 - a),
      top[2] * a + under[2] * (1 - a),
      1,
    ];
  };
  const hex = (c: Rgba): string =>
    '#' +
    c
      .slice(0, 3)
      .map((v) =>
        Math.round(Math.min(255, Math.max(0, v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');

  /** The opaque colour behind `el`: its own and its ancestors' backgrounds, blended bottom up. */
  const backgroundOf = (el: Element): Rgba => {
    const layers: Rgba[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) break;
      }
    }
    // Nothing opaque up to <html>: the canvas, white unless the page is dark.
    let result: Rgba =
      layers.length > 0 && layers[layers.length - 1]![3] >= 1
        ? layers.pop()!
        : getComputedStyle(document.documentElement).colorScheme.includes('dark')
          ? [0, 0, 0, 1]
          : [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) result = over(layers[i]!, result);
    return result;
  };

  const opacityOf = (el: Element): number => {
    let o = 1;
    for (let node: Element | null = el; node; node = node.parentElement) {
      o *= Number(getComputedStyle(node).opacity);
    }
    return o;
  };

  const visible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.display === 'none') return false;
    const rect = el.getBoundingClientRect();
    // 1px boxes are the visually-hidden pattern: read by screen readers, never seen.
    return rect.width > 1 && rect.height > 1;
  };

  const labelOf = (el: Element, text: string): string => {
    const named = el.closest('[aria-label]')?.getAttribute('aria-label');
    const base = text || named || el.tagName.toLowerCase();
    const short = base.replace(/\s+/g, ' ').trim().slice(0, 50);
    return `"${short}" <${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}>`;
  };

  const samples: Sample[] = [];
  const add = (kind: Sample['kind'], el: Element, colour: string, text: string): void => {
    if (el.closest(':disabled')) return; // §25: deliberately disabled controls are exempt.
    const opacity = opacityOf(el);
    if (opacity < 0.6) return;
    const fg = parse(colour);
    if (!fg) return;
    const bg = backgroundOf(el);
    const drawn = over([fg[0], fg[1], fg[2], fg[3] * opacity], bg);
    const style = getComputedStyle(el);
    const size = Number.parseFloat(style.fontSize);
    const weight = Number(style.fontWeight);
    samples.push({
      kind,
      label: labelOf(el, text),
      fg: hex(drawn),
      bg: hex(bg),
      large: kind === 'text' && (size >= 24 || (size >= 18.66 && weight >= 700)),
    });
  };

  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    if (!visible(el)) continue;
    const style = getComputedStyle(el);

    if (el.tagName.toLowerCase() === 'svg') {
      // Icons draw with currentColor on their shapes; take the first painted stroke or fill. The
      // <svg> itself is not a shape (its default fill is black even when nothing uses it).
      // A chart's background grid is decoration, not something to read (WCAG 1.4.11 covers only
      // the marks needed to understand it), so a chart is judged by its axes and data lines, and a
      // chart that draws nothing but its grid has nothing to judge.
      // Shapes inside <defs> (a chart's clip path) are never drawn.
      const allShapes = Array.from(
        el.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon'),
      ).filter((shape) => !shape.closest('defs'));
      const found = allShapes.filter((shape) => !shape.closest('.recharts-cartesian-grid'));
      if (allShapes.length > 0 && found.length === 0) continue;
      const shapes = found.length > 0 ? found : [el];
      for (const shape of shapes) {
        const s = getComputedStyle(shape);
        const paint = s.stroke !== 'none' ? s.stroke : s.fill !== 'none' ? s.fill : null;
        if (paint && parse(paint)) {
          add('icon', el, paint, '');
          break;
        }
      }
      continue;
    }

    // A checkbox or radio never draws its `value` ("on"); task-actions.spec.ts's switches, on a
    // coloured track, are the case that showed it.
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      continue;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el.value) add('text', el, style.color, el.value);
      else if (el.placeholder) {
        add('text', el, getComputedStyle(el, '::placeholder').color, el.placeholder);
      }
      continue;
    }
    if (el instanceof HTMLSelectElement) {
      const chosen = el.selectedOptions[0]?.textContent ?? '';
      if (chosen.trim()) add('text', el, style.color, chosen);
      continue;
    }

    const ownText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim();
    if (ownText) add('text', el, style.color, ownText);
  }
  return samples;
}
