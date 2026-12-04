// The Axion Flow mark and wordmark as inline SVG, drawn in the current text colour so they follow
// the theme. Both are decorative here: the element around them carries the accessible name.
import {
  MARK_LETTERS_PATH,
  MARK_BAR_PATH,
  MARK_STROKE_WIDTH,
  MARK_VIEW_BOX,
  WORDMARK_AXION_PATH,
  WORDMARK_FLOW_PATH,
  WORDMARK_STROKE_WIDTH,
  WORDMARK_VIEW_BOX,
} from './logoPaths.js';

/** The A and F sharing a stem, crossed by a bar; sized by CSS through `className`. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={MARK_VIEW_BOX} aria-hidden="true" focusable="false">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth={MARK_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={MARK_LETTERS_PATH} />
        <path d={MARK_BAR_PATH} />
      </g>
    </svg>
  );
}

/** "AXION FLOW" drawn in strokes; sized by CSS through `className`. */
export function LogoWordmark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={WORDMARK_VIEW_BOX} aria-hidden="true" focusable="false">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth={WORDMARK_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={WORDMARK_AXION_PATH} />
        <path d={WORDMARK_FLOW_PATH} />
      </g>
    </svg>
  );
}
