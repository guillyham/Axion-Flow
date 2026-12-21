// Line icons from the Fluxo mockup. Decorative: always aria-hidden; the text next to them (or the
// control's label) says what they mean.
import type { ReactNode } from 'react';

export function Icon({
  size = 14,
  viewBox = '0 0 16 16',
  children,
}: {
  size?: number;
  viewBox?: string;
  children: ReactNode;
}) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const BoardIcon = () => (
  <Icon>
    <rect x="2" y="2.5" width="3.4" height="11" rx="1" />
    <rect x="6.3" y="2.5" width="3.4" height="7" rx="1" />
    <rect x="10.6" y="2.5" width="3.4" height="9" rx="1" />
  </Icon>
);

export const ChevronDown = ({ size = 12 }: { size?: number }) => (
  <Icon size={size} viewBox="0 0 24 24">
    <path d="M6 9l6 6 6-6" strokeWidth="2" />
  </Icon>
);

export const ClockOff = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M3.8 12.2l8.4-8.4" />
  </Icon>
);

export const ClockOn = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.8V8l2 1.4" />
  </Icon>
);

export const ClockPaused = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M6.6 5.6v4.8M9.4 5.6v4.8" />
  </Icon>
);

export const ClockDone = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M5.4 8.2l1.8 1.8 3.4-3.6" />
  </Icon>
);

export const Lock = ({ size = 13 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3" y="7" width="10" height="7" rx="1.6" />
    <path d="M5.2 7V5a2.8 2.8 0 015.6 0v2" />
  </Icon>
);

// The row actions of Configurações (settings/RowActions.tsx): Desbloquear, Arquivar, Restaurar,
// Desativar and Reativar, beside Lock, Pencil and Trash.
export const Unlock = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3" y="7" width="10" height="7" rx="1.6" />
    <path d="M5.2 7V5a2.8 2.8 0 0 1 5.4-1" />
  </Icon>
);

/** A box with its lid: put away, kept. */
export const Archive = () => (
  <Icon size={16}>
    <rect x="2" y="2.8" width="12" height="3.2" rx="1" />
    <path d="M3.2 6v6.2c0 .6.4 1 1 1h7.6c.6 0 1-.4 1-1V6M6.6 8.8h2.8" />
  </Icon>
);

/** An arrow coming back round: out of the archive again. */
export const Restore = () => (
  <Icon size={16}>
    <path d="M3 8a5 5 0 1 0 1.5-3.6" />
    <path d="M3 2.6v2.6h2.6" />
  </Icon>
);

/** A person with a minus: can no longer log in. */
export const PersonOff = () => (
  <Icon size={16}>
    <circle cx="6.5" cy="5.2" r="2.6" />
    <path d="M1.8 13.6c.6-2.6 2.4-4 4.7-4 1.1 0 2.1.3 2.9.9" />
    <path d="M10.5 11.2h4" />
  </Icon>
);

/** A person with a tick: back in. */
export const PersonCheck = () => (
  <Icon size={16}>
    <circle cx="6.5" cy="5.2" r="2.6" />
    <path d="M1.8 13.6c.6-2.6 2.4-4 4.7-4 1.1 0 2.1.3 2.9.9" />
    <path d="M10.2 11.4l1.6 1.6 2.8-3" />
  </Icon>
);

export const Calendar = () => (
  <Icon size={13}>
    <rect x="2" y="3" width="12" height="11" rx="2" />
    <path d="M2 6.5h12M5.2 1.6v2.6M10.8 1.6v2.6" />
  </Icon>
);

export const Folder = () => (
  <Icon size={13}>
    <path d="M1.8 4.2c0-.6.4-1 1-1h3l1.4 1.5h6c.6 0 1 .4 1 1v6.6c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z" />
  </Icon>
);

export const Flag = ({ filled = false, size = 14 }: { filled?: boolean; size?: number }) => (
  <svg
    className="icon"
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M3.2 14.2V2.4M3.2 2.8h9l-2 2.8 2 2.8h-9z" />
  </svg>
);

export const Plus = () => (
  <Icon size={13}>
    <path d="M8 3v10M3 8h10" />
  </Icon>
);

// Theme button: the sun shows in dark (switch to light), the moon in light (switch to dark).
export const Sun = () => (
  <Icon size={17}>
    <path d="M8 5.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6zM8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1" />
  </Icon>
);

export const Moon = () => (
  <Icon size={17}>
    <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z" />
  </Icon>
);

export const ChevronLeft = ({ size = 14 }: { size?: number }) => (
  <Icon size={size} viewBox="0 0 24 24">
    <path d="M15 6l-6 6 6 6" strokeWidth="2" />
  </Icon>
);

export const ChevronRight = ({ size = 14 }: { size?: number }) => (
  <Icon size={size} viewBox="0 0 24 24">
    <path d="M9 6l6 6-6 6" strokeWidth="2" />
  </Icon>
);

export const Close = ({ size = 12 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M4 4l8 8M12 4l-8 8" strokeWidth="1.6" />
  </Icon>
);

// "Abrir em janela": a window with its title bar.
export const OpenWindow = ({ size = 13 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M2 6h12" />
  </Icon>
);

export const Paperclip = () => (
  <Icon>
    <path d="M10.6 4.6l-4.7 4.7a1.2 1.2 0 0 0 1.7 1.7l5-5a2.6 2.6 0 0 0-3.7-3.7l-5 5a4 4 0 0 0 5.7 5.7l4.4-4.4" />
  </Icon>
);

export const Download = () => (
  <Icon size={15}>
    <path d="M8 2.5v8M4.5 7.2L8 10.7l3.5-3.5M3 13.5h10" />
  </Icon>
);

export const Send = () => (
  <Icon size={16}>
    <path d="M2.5 8h10.5M9 3.8L13.2 8 9 12.2" />
  </Icon>
);

export const ChainLink = () => (
  <Icon size={13}>
    <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />
  </Icon>
);

// "⋯": the task's actions menu on a card and in the task screen.
export const More = () => (
  <Icon>
    <circle cx="3.5" cy="8" r="0.9" fill="currentColor" />
    <circle cx="8" cy="8" r="0.9" fill="currentColor" />
    <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
  </Icon>
);

// Kanban (W6): the drag handle and the selection bar's actions.
export const Grip = () => (
  <Icon size={12}>
    <circle cx="6" cy="4" r="0.9" fill="currentColor" />
    <circle cx="10" cy="4" r="0.9" fill="currentColor" />
    <circle cx="6" cy="8" r="0.9" fill="currentColor" />
    <circle cx="10" cy="8" r="0.9" fill="currentColor" />
    <circle cx="6" cy="12" r="0.9" fill="currentColor" />
    <circle cx="10" cy="12" r="0.9" fill="currentColor" />
  </Icon>
);

export const Deliver = () => (
  <Icon size={16}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M5.3 8.2l1.9 1.9 3.6-3.8" />
  </Icon>
);

export const MoveStage = () => (
  <Icon size={16}>
    <rect x="1.8" y="2.5" width="4.4" height="11" rx="1" />
    <path d="M8.6 8h5.6M11.8 5.6 14.2 8l-2.4 2.4" />
  </Icon>
);

// The board switcher's favourite star: an outline, filled for a starred board.
export const Star = ({ filled = false }: { filled?: boolean }) => (
  <Icon size={15}>
    <path
      d="M8 1.9 9.8 5.6l4.1.6-3 2.9.7 4.1L8 11.3l-3.6 1.9.7-4.1-3-2.9 4.1-.6Z"
      fill={filled ? 'currentColor' : 'none'}
    />
  </Icon>
);

export const People = () => (
  <Icon size={16}>
    <circle cx="6" cy="5.4" r="2.4" />
    <path d="M1.8 13.4c.5-2.3 2.2-3.6 4.2-3.6s3.7 1.3 4.2 3.6" />
    <path d="M10.6 3.3a2.3 2.3 0 0 1 0 4.4M12 9.9c1.2.5 2 1.7 2.3 3.5" />
  </Icon>
);

export const CalendarLarge = () => (
  <Icon size={16}>
    <rect x="2" y="3" width="12" height="11" rx="2" />
    <path d="M2 6.5h12M5.2 1.6v2.6M10.8 1.6v2.6" />
  </Icon>
);

export const FolderLarge = () => (
  <Icon size={16}>
    <path d="M1.8 4.2c0-.6.4-1 1-1h3l1.4 1.5h6c.6 0 1 .4 1 1v6.6c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z" />
  </Icon>
);

/** The selection bar's "Alterar tipo" (to confirm, spec §27). */
export const Grid = () => (
  <Icon size={16}>
    <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1" />
    <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1" />
    <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1" />
    <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1" />
  </Icon>
);

/** The selection bar's "Urgente" (to confirm, spec §27). */
export const Square = () => (
  <Icon size={16}>
    <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" />
  </Icon>
);

export const Trash = () => (
  <Icon size={16}>
    <path d="M2.6 4.2h10.8M6.2 4.2V2.6h3.6v1.6M4 4.2l.7 9.2h6.6l.7-9.2" />
  </Icon>
);

export const Search = () => (
  <Icon size={13}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.4 10.4 14 14" />
  </Icon>
);

// "Copiar o link": two chain links (task.dc.html, the task screen's top row).
export const LinkIcon = () => (
  <Icon size={18} viewBox="0 0 24 24">
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" strokeWidth="2" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" strokeWidth="2" />
  </Icon>
);

// "Compartilhar": three linked dots, the common share sign.
export const ShareIcon = () => (
  <Icon size={18} viewBox="0 0 24 24">
    <circle cx="18" cy="5" r="2.5" strokeWidth="2" />
    <circle cx="6" cy="12" r="2.5" strokeWidth="2" />
    <circle cx="18" cy="19" r="2.5" strokeWidth="2" />
    <path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4" strokeWidth="2" />
  </Icon>
);

// "Abrir em aba": a tab (the task window's bar).
// "Mover para mini janela": a small window in the corner of a large one.
export const MiniWindowIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <rect x="8.5" y="8.5" width="4" height="3" rx="0.6" />
  </Icon>
);

export const TabIcon = () => (
  <Icon>
    <path d="M2 5.5V3.5c0-.6.4-1 1-1h3.5l1.5 2h5c.6 0 1 .4 1 1v7c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
  </Icon>
);

// Top bar and board strip (board.dc.html): the notifications bell and the board settings gear.
export const Bell = () => (
  <Icon size={17} viewBox="0 0 24 24">
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z" />
    <path d="M10 20a2 2 0 0 0 4 0" />
  </Icon>
);

// Tarefas recentes in the top bar: a clock whose hand-drawn rim turns back, as "history".
export const History = () => (
  <Icon size={17} viewBox="0 0 24 24">
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3 3.5V8h4.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

export const Gear = () => (
  <Icon size={16} viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Icon>
);

// "↪" in the new-task form's bottom bar: the tasks that follow this one (Runrun.it's icon).
export const FollowupArrow = () => (
  <Icon size={18}>
    <path d="M2.5 3v3.5a3 3 0 0 0 3 3h8M10.5 6.5l3 3-3 3" />
  </Icon>
);

// "Atribuir" on a Backlog suggestion in Capacidade: a person with a plus.
export const PersonPlus = () => (
  <Icon size={16}>
    <circle cx="6.5" cy="5.2" r="2.6" />
    <path d="M1.8 13.6c.6-2.6 2.5-4 4.7-4s4.1 1.4 4.7 4M12.5 4.5v4M10.5 6.5h4" />
  </Icon>
);

// One person: the person side of Alocados in the new-task form.
export const Person = () => (
  <Icon size={16}>
    <circle cx="8" cy="5.2" r="2.6" />
    <path d="M3.2 13.6c.6-2.6 2.5-4 4.8-4s4.2 1.4 4.8 4" />
  </Icon>
);

/* The Eu screen (eu.dc.html): play and pause on a task row, its small counts, the ✓ that delivers
   it, and the Ordenar and Quadro field buttons. */
export const Play = () => (
  <Icon size={14}>
    <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" />
  </Icon>
);

/** Play as an outline, on the task screen's blue button. */
export const PlayOutline = () => (
  <Icon size={20}>
    <path d="M5 3.5v9l7.5-4.5z" />
  </Icon>
);

export const Pause = ({ size = 14 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M5.5 3.5v9M10.5 3.5v9" />
  </Icon>
);

// The board's filter sidebar and cards (board.dc.html).
export const FilterLines = () => (
  <Icon size={16}>
    <path d="M2 3.5h12M4.5 8h7M7 12.5h2" />
  </Icon>
);

export const ChevronDownSmall = () => (
  <Icon>
    <path d="M4 6l4 4 4-4" strokeWidth="1.6" />
  </Icon>
);

export const Tag = () => (
  <Icon size={11}>
    <path d="M2 2.5h5.2l6.5 6.5-4.7 4.7L2.5 7.2z" />
    <circle cx="5.2" cy="5.2" r=".9" />
  </Icon>
);

export const Checklist = () => (
  <Icon size={13}>
    <rect x="2" y="2" width="12" height="12" rx="2.5" />
    <path d="M5 8.2l2.2 2.2L11 6" />
  </Icon>
);

export const CommentBubble = () => (
  <Icon size={13}>
    <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
  </Icon>
);

export const Check = ({ size = 13 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M3 8.2l3 3L13 4.5" />
  </Icon>
);

export const SortLines = () => (
  <Icon size={13}>
    <path d="M4 3v10M2 11l2 2 2-2M8 4.5h6M8 8h4.5M8 11.5h3" />
  </Icon>
);

// Which way a list runs (Eu's Crescente / Decrescente): the arrow and bars growing the same way.
export const SortAscending = () => (
  <Icon size={14}>
    <path d="M4 13V3M2 5l2-2 2 2M8 4.5h3M8 8h4.5M8 11.5h6" />
  </Icon>
);

export const SortDescending = () => (
  <Icon size={14}>
    <path d="M4 3v10M2 11l2 2 2-2M8 4.5h6M8 8h4.5M8 11.5h3" />
  </Icon>
);

// The board's tools on the tab strip (board.dc.html): alerts, sprint charts, card fields.
export const Warning = () => (
  <Icon size={15}>
    <path d="M8 2.2l6.2 11H1.8z" />
    <path d="M8 6.5v3M8 11.4h.01" />
  </Icon>
);

export const BarChart = () => (
  <Icon size={16}>
    <path d="M2.5 13.5h11" />
    <path d="M4.5 11V8M8 11V4.5M11.5 11V6.5" />
  </Icon>
);

export const CardLines = () => (
  <Icon size={16}>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M4.8 5.6h4M4.8 8h6.4M4.8 10.4h2.4" />
  </Icon>
);

/** Small warning for card alert badges. */
export const WarningSmall = () => (
  <Icon size={12}>
    <path d="M8 2.2l6.2 11H1.8z" strokeWidth="1.6" />
    <path d="M8 6.5v3M8 11.4h.01" strokeWidth="1.6" />
  </Icon>
);

/** The timer's play and pause: filled shapes, not lines. */
export const PlayFilled = () => (
  <svg className="icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2.2 1l6.6 4-6.6 4z" fill="currentColor" />
  </svg>
);

export const PauseFilled = () => (
  <svg className="icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2 1h2.2v8H2zM5.8 1H8v8H5.8z" fill="currentColor" />
  </svg>
);

export const PlusSmall = () => (
  <Icon size={11} viewBox="0 0 12 12">
    <path d="M6 2v8M2 6h8" strokeWidth="1.6" />
  </Icon>
);

// The edit hint beside an empty value on the task screen ("Sem projeto"), on hover or focus; larger
// as the icon-only buttons that change something (Editar, Alterar projeto).
export const Pencil = ({ size = 12 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M10.8 2.7l2.5 2.5-7.6 7.6-3.2.7.7-3.2z" />
    <path d="M9.4 4.1l2.5 2.5" />
  </Icon>
);

/** The login's password eye: shows what was typed. */
export const EyeIcon = () => (
  <Icon size={16}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </Icon>
);

/** The login's password eye, crossed out: hides what was typed again. */
export const EyeOffIcon = () => (
  <Icon size={16}>
    <path d="M6.2 3.8A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2" />
    <path d="M10.9 11.7A6.4 6.4 0 0 1 8 12.5C3.9 12.5 1.5 8 1.5 8a11.4 11.4 0 0 1 2.9-3.4" />
    <path d="M6.6 6.6a2 2 0 0 0 2.8 2.8" />
    <path d="M2 2l12 12" />
  </Icon>
);

/** A warning next to an error message (the login's wrong password), or time off ahead (Equipes). */
export const AlertIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="6.25" />
    <path d="M8 4.75v3.75" />
    <path d="M8 11.1v.01" />
  </Icon>
);

/** The @ sign: a mention. */
export const AtSign = () => (
  <Icon size={16}>
    <circle cx="8" cy="8" r="2.4" />
    <path d="M10.4 5.6v3.3a1.6 1.6 0 0 0 3.2 0V8a5.6 5.6 0 1 0-2.2 4.5" />
  </Icon>
);

/** A file with code brackets: Relatórios › Criar relatório personalizado (SQL). */
export const SqlFile = ({ size = 14 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M9.5 1.8H4.2a1.2 1.2 0 0 0-1.2 1.2v10a1.2 1.2 0 0 0 1.2 1.2h7.6a1.2 1.2 0 0 0 1.2-1.2V5.3z" />
    <path d="M9.5 1.8v3.5H13" />
    <path d="M6.6 8.2L5.2 9.8l1.4 1.6M9.4 8.2l1.4 1.6-1.4 1.6" />
  </Icon>
);

// The new-task form's Fluxo column (docs/design/new-task/new-task.html): the automation's mark and
// the arrow between the steps of a type's path.
export const Bolt = ({ size = 13 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M8.8 1.5L3 9h4.5l-.8 5.5L12.5 7H8z" />
  </Icon>
);

export const ArrowRight = ({ size = 10 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Icon>
);

// Configurações › Backup's destinations (settings/backups/DestinationButtons.tsx): this server's
// disk, S3-compatible storage (a bucket in the cloud), another server over SFTP, Google Drive; and
// the encryption key.
export const ServerIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="2.5" y="2.5" width="11" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="11" height="4.5" rx="1" />
    <path d="M5 4.75h.01M5 11.25h.01M8 4.75h3M8 11.25h3" />
  </Icon>
);

export const CloudIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M4.6 12.5h7a2.9 2.9 0 0 0 .4-5.8 4 4 0 0 0-7.7-.9A3.4 3.4 0 0 0 4.6 12.5z" />
  </Icon>
);

export const RemoteServerIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="2.5" y="2" width="11" height="7.5" rx="1" />
    <path d="M8 9.5v2.5M3 14h10M5 5.75h.01M8 5.75h3" />
  </Icon>
);

export const DriveIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M6 2.5h4l4 7-2 3.5H4l-2-3.5z" />
    <path d="M6 2.5l4 7H2M10 2.5l-6 10.5" />
  </Icon>
);

export const KeyIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="5.5" cy="10.5" r="3" />
    <path d="M7.6 8.4L13.5 2.5M11.2 4.8l1.6 1.6M9.6 6.4l1.2 1.2" />
  </Icon>
);

// Screen tabs (screen-tabs/ScreenTab.tsx): a building for Clientes and a client, and code
// brackets for the API's documentation.
export const Building = () => (
  <Icon>
    <rect x="3" y="2" width="10" height="12" rx="1" />
    <path d="M6 5h1M9 5h1M6 8h1M9 8h1M7 14v-3h2v3" />
  </Icon>
);

export const CodeBrackets = () => (
  <Icon>
    <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />
  </Icon>
);
