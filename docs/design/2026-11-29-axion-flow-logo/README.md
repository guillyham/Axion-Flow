# Axion Flow logo

The product's name is **Axion Flow** (code name RR, which the repository, packages, database and
environment variables keep). The user chose direction 2, "Cruzamento", in black and white on
2026-11-29.

- **Mark**: the user's own drawing (2026-11-29; the first X looked too much like X/Twitter's): an A and an F sharing one stem, the initials of Axion Flow, crossed by one bar.
- **Wordmark**: "AXION FLOW" in capitals drawn with round strokes, not set in a font, so there is
  no font file to load or license.
- **Colour**: one colour, the theme's text colour: near-white `#eef0f4` on dark, near-black
  `#14161b` on light (`--color-text` in `apps/web/src/styles/tokens.css`). Against the top bar
  that is far above the 3:1 an icon needs.

## Files

| File                                    | What it is                                                 |
| --------------------------------------- | ---------------------------------------------------------- |
| `axion-flow-mark-on-dark.svg`           | The mark for dark backgrounds                              |
| `axion-flow-mark-on-light.svg`          | The mark for light backgrounds                             |
| `axion-flow-wordmark-on-dark.svg`       | The wordmark for dark backgrounds                          |
| `axion-flow-wordmark-on-light.svg`      | The wordmark for light backgrounds                         |
| `axion-flow-logo-on-dark.svg`           | Mark and wordmark side by side, for dark backgrounds       |
| `axion-flow-logo-on-light.svg`          | Mark and wordmark side by side, for light backgrounds      |
| `axion-flow-*-black.svg`, `*-white.svg` | Monochrome versions in pure black and pure white, to print |
| `axion-flow-icon-tile.svg`              | The light mark on a dark tile: the source of the PNGs      |
| `directions.html`, `directions.jpg`     | The four directions the user chose from                    |

In the app:

- `apps/web/src/brand/logoPaths.ts` holds the paths; `Logo.tsx` draws them in `currentColor`.
- `apps/web/public/favicon.svg` follows the browser's light or dark tab strip;
  `favicon-32.png` and `apple-touch-icon.png` (180 px, square, iOS rounds it) are the fallbacks.
- `apps/web/src/brand/logoPaths.test.ts` checks that every SVG file here and in `public/` draws the
  same paths as `logoPaths.ts`.

## Changing the logo

Change the paths in `logoPaths.ts`, then rewrite the SVG files here and in `apps/web/public/` with the
same paths (the test above fails until they match), and render `axion-flow-icon-tile.svg` again
at 32 and 180 px for the PNGs (any browser screenshot at that size, transparent background for
the 32 px one).
