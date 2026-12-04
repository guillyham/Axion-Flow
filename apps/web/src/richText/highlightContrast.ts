// Pick black or white ink by WCAG contrast against the effective, alpha-composited background.
import { luminance } from '../theme/contrast.js';

export type Rgba = [number, number, number, number];

export function parseCssColor(value: string): Rgba | null {
  const source = value.trim().toLowerCase();
  if (source === 'transparent') return [0, 0, 0, 0];
  if (source.startsWith('#')) {
    let digits = source.slice(1);
    if (digits.length === 3 || digits.length === 4)
      digits = [...digits].map((digit) => digit.repeat(2)).join('');
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(digits)) return null;
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
      digits.length === 8 ? parseInt(digits.slice(6), 16) / 255 : 1,
    ];
  }
  const rgb = source.startsWith('rgb');
  const srgb = source.startsWith('color(srgb ');
  if (!rgb && !srgb) return null;
  const values = source
    .slice(source.indexOf('(') + 1, -1)
    .replace(/^srgb\s+/, '')
    .split(/[,\s/]+/)
    .filter(Boolean);
  if (values.length < 3) return null;
  const channels = values
    .slice(0, 3)
    .map((channel) => parseFloat(channel) * (channel.endsWith('%') ? 2.55 : srgb ? 255 : 1));
  const alpha = values[3] ? parseFloat(values[3]) / (values[3].endsWith('%') ? 100 : 1) : 1;
  if (![...channels, alpha].every(Number.isFinite)) return null;
  return [channels[0]!, channels[1]!, channels[2]!, alpha];
}

export function compositeColor(front: Rgba, back: Rgba): Rgba {
  const alpha = front[3] + back[3] * (1 - front[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const channel = (index: 0 | 1 | 2) =>
    (front[index] * front[3] + back[index] * back[3] * (1 - front[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
}

export function highlightInk(background: Rgba): 'dark' | 'light' {
  const hex =
    '#' +
    background
      .slice(0, 3)
      .map((channel) =>
        Math.round(Math.max(0, Math.min(255, channel)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  const light = luminance(hex);
  const darkRatio = (light + 0.05) / 0.05;
  const lightRatio = 1.05 / (light + 0.05);
  return darkRatio >= lightRatio ? 'dark' : 'light';
}
