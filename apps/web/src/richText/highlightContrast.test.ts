import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../theme/contrast.js';
import { compositeColor, highlightInk, parseCssColor, type Rgba } from './highlightContrast.js';

describe('adaptive highlight contrast', () => {
  it.each(['#ffff00', '#fff1a8', '#ff00ff', '#00ffff', '#ffffff', '#000000', '#123456', '#4d4210'])(
    'chooses readable ink for %s',
    (background) => {
      const ink = highlightInk(parseCssColor(background)!);
      expect(
        contrastRatio(ink === 'dark' ? '#000000' : '#ffffff', background),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
  it('adapts to alpha-composited highlights rather than ignoring their surface', () => {
    const yellow: Rgba = [255, 255, 0, 0.1];
    expect(highlightInk(compositeColor(yellow, [0, 0, 0, 1]))).toBe('light');
    expect(highlightInk(compositeColor(yellow, [255, 255, 255, 1]))).toBe('dark');
  });
  it('reads computed browser colour formats', () => {
    expect(parseCssColor('rgb(255, 255, 0)')).toEqual([255, 255, 0, 1]);
    expect(parseCssColor('rgba(255, 255, 0, 0.5)')).toEqual([255, 255, 0, 0.5]);
    expect(parseCssColor('color(srgb 1 1 0 / 0.5)')).toEqual([255, 255, 0, 0.5]);
    expect(parseCssColor('var(--unknown)')).toBeNull();
  });
});
