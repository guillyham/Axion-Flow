/*
 * The Axion Flow logo's shapes, the one source the app's components draw from
 * (docs/design/2026-11-29-axion-flow-logo/README.md). The mark is the user's own drawing
 * (2026-11-29, replacing an X that looked too much like X/Twitter's): an A and an F sharing one
 * stem, the initials of Axion Flow, crossed by one bar. The wordmark is drawn with round strokes, not set in a font, so
 * there is no font to load or license. Both are one colour (the user chose black and white,
 * 2026-11-29): they take the theme's text colour through `currentColor`.
 *
 * The SVG files in apps/web/public and in the design folder repeat these paths; logoPaths.test.ts
 * keeps them in step.
 */

export const MARK_VIEW_BOX = '0 0 24 24';
/** Thinner than the wordmark: the mark is narrow, and a heavier stroke closes the A's apex at 16 px. */
export const MARK_STROKE_WIDTH = 2.2;
/** The A's left leg up to the apex, the F's arm out to the top right, and the long stem down. */
export const MARK_LETTERS_PATH = 'M8 15.6L11.6 4.5L14.5 2M11.6 4.5L12.2 22';
/** The bar across the A's leg and the stem, rising to the right. */
export const MARK_BAR_PATH = 'M7.9 12.4L16.1 6.8';

/** "AXION FLOW" on a 20-unit cap height with 2 units around it for the round stroke ends. */
export const WORDMARK_VIEW_BOX = '0 0 199.5 24';
export const WORDMARK_STROKE_WIDTH = 3.4;
export const WORDMARK_AXION_PATH =
  'M2 22L10 2L18 22M5.6 15H14.4M24.5 2L39.5 22M39.5 2L24.5 22M46 2V22M62.5 2A10 10 0 1 1 62.5 22A10 10 0 1 1 62.5 2ZM79 22V2L94 22V2';
export const WORDMARK_FLOW_PATH =
  'M123 2H111V22M111 11.5H121M129.5 2V22H140.5M157 2A10 10 0 1 1 157 22A10 10 0 1 1 157 2ZM173.5 2L179.5 22L185.5 5L191.5 22L197.5 2';
