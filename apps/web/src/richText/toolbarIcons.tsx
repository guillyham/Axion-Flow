// The description toolbar's line icons. Decorative: each button's label says what it does.
import { Icon } from '../components/icons.js';

export const Undo = () => (
  <Icon size={16}>
    <path d="M5.5 3.5L2.5 6.5l3 3M2.8 6.5h6.7a4 4 0 0 1 0 8H7" />
  </Icon>
);

export const Redo = () => (
  <Icon size={16}>
    <path d="M10.5 3.5l3 3-3 3M13.2 6.5H6.5a4 4 0 0 0 0 8H9" />
  </Icon>
);

export const Bold = () => (
  <Icon size={16}>
    <path
      d="M4.5 2.8h4.3a2.6 2.6 0 0 1 0 5.2H4.5zM4.5 8h5a2.6 2.6 0 0 1 0 5.2h-5z"
      strokeWidth="2"
    />
  </Icon>
);

export const Italic = () => (
  <Icon size={16}>
    <path d="M7 2.8h5M4 13.2h5M9.6 2.8L6.4 13.2" strokeWidth="1.8" />
  </Icon>
);

export const Underline = () => (
  <Icon size={16}>
    <path d="M4.5 2.5v5a3.5 3.5 0 0 0 7 0v-5M3.5 14h9" strokeWidth="1.8" />
  </Icon>
);

export const Strike = () => (
  <Icon size={16}>
    <path d="M2.5 8h11M11 4.2C10.4 3.2 9.3 2.6 8 2.6c-1.9 0-3.2 1-3.2 2.4 0 .9.5 1.6 1.4 2M5 11.6c.6 1.1 1.7 1.8 3.2 1.8 2 0 3.3-1 3.3-2.5 0-.6-.2-1.1-.6-1.5" />
  </Icon>
);

export const TextColor = () => (
  <Icon size={16}>
    <path d="M4.5 11L8 2.8 11.5 11M5.7 8.3h4.6" strokeWidth="1.7" />
    <path d="M3 14h10" strokeWidth="2" />
  </Icon>
);

export const Highlighter = () => (
  <Icon size={16}>
    <path d="M10.2 2.6l3.2 3.2-6.2 6.2-3.2-3.2zM4 9l-1.6 4.6L7 12" />
  </Icon>
);

export const LinkChain = () => (
  <Icon size={16}>
    <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />
  </Icon>
);

/** A "#": a link to another task. */
export const TaskHash = () => (
  <Icon size={16}>
    <path d="M6.2 2.5L4.8 13.5M11.2 2.5L9.8 13.5M2.8 5.8h11M2.2 10.2h11" />
  </Icon>
);

export const OrderedList = () => (
  <Icon size={16}>
    <path d="M7 4h7M7 8h7M7 12h7M2.5 2.8h1v3M2.3 9.2c.3-.5 1.8-.6 1.8.3 0 .7-1.8 1.2-1.8 2h1.9" />
  </Icon>
);

export const BulletList = () => (
  <Icon size={16}>
    <path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5" />
    <circle cx="3" cy="4" r="0.9" fill="currentColor" />
    <circle cx="3" cy="8" r="0.9" fill="currentColor" />
    <circle cx="3" cy="12" r="0.9" fill="currentColor" />
  </Icon>
);

export const AlignLeft = () => (
  <Icon size={16}>
    <path d="M2.5 3.5h11M2.5 6.5h7M2.5 9.5h11M2.5 12.5h7" />
  </Icon>
);

export const AlignCenter = () => (
  <Icon size={16}>
    <path d="M2.5 3.5h11M4.5 6.5h7M2.5 9.5h11M4.5 12.5h7" />
  </Icon>
);

export const AlignRight = () => (
  <Icon size={16}>
    <path d="M2.5 3.5h11M6.5 6.5h7M2.5 9.5h11M6.5 12.5h7" />
  </Icon>
);

export const AlignJustify = () => (
  <Icon size={16}>
    <path d="M2.5 3.5h11M2.5 6.5h11M2.5 9.5h11M2.5 12.5h11" />
  </Icon>
);

export const Checklist = () => (
  <Icon size={16}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    <path d="M5.3 8.2l1.9 1.9 3.6-4" />
  </Icon>
);

export const Paragraph = () => (
  <Icon size={16}>
    <path d="M9 13.5V2.5M12 13.5V2.5M13.5 2.5H6.8a3 3 0 0 0 0 6H9" />
  </Icon>
);

export const Quote = () => (
  <Icon size={16}>
    <path d="M3 9.5V7.2C3 5 4 3.8 6 3.5M3 9.5h3v3.2H3zM9.5 9.5V7.2c0-2.2 1-3.4 3-3.7M9.5 9.5h3v3.2h-3z" />
  </Icon>
);

export const CodeBlock = () => (
  <Icon size={16}>
    <path d="M5.2 4.5L1.8 8l3.4 3.5M10.8 4.5L14.2 8l-3.4 3.5M9.2 2.8L6.8 13.2" />
  </Icon>
);

export const Expand = () => (
  <Icon size={16}>
    <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
  </Icon>
);

export const Shrink = () => (
  <Icon size={16}>
    <path d="M13.5 6.5h-4v-4M9.5 6.5l4-4M2.5 9.5h4v4M6.5 9.5l-4 4" />
  </Icon>
);

/** Código: the Markdown mark, an "M" and a down arrow in a frame. */
export const MarkdownSource = () => (
  <Icon size={16}>
    <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" />
    <path d="M4 10V6l1.75 2L7.5 6v4M10.5 6v4M9 8.5l1.5 1.5L12 8.5" />
  </Icon>
);

/** Visual: an eye, the text as it will be read. */
export const VisualView = () => (
  <Icon size={16}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
  </Icon>
);
