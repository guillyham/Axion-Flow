// Rich-text colours: legacy theme-aware palette variables plus custom six-digit hex values.
// The API rejects all other colour styles; highlight ink adapts in the editor's view.

export const RICH_HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const RICH_TEXT_COLORS = ['red', 'orange', 'green', 'blue', 'purple', 'gray'] as const;
export type RichTextColor = (typeof RICH_TEXT_COLORS)[number];

export const RICH_HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
export type RichHighlightColor = (typeof RICH_HIGHLIGHT_COLORS)[number];

/** The stored value of a text colour, as `style="color: …"` holds it. */
export function richTextColorValue(color: RichTextColor): string {
  return `var(--color-rich-${color})`;
}

/** The stored value of a highlight, as `<mark data-color="…">` holds it. */
export function richHighlightValue(color: RichHighlightColor): string {
  return `var(--color-rich-mark-${color})`;
}
