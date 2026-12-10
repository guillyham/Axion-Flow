// A small (?) beside a label that holds the longer explanation, so the form itself keeps one short
// line. It opens on hover or keyboard focus, Esc closes it, and it is the button's description for
// screen readers. Used by the new-task form, Meu perfil's preferences and Relatórios' Criar novo.
// `Hint` is the same bubble on another marker: Equipes' "!" for time off ahead.
//
// The bubble is fixed to the screen beside its (?) and kept inside the window (useScreenPlacement),
// like every floating list: centred under a (?) near the window's edge it was cut off (owner,
// 2026-12-04), and a dialog's scrolling body would clip it too.
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreenPlacement } from './useScreenPlacement.js';

/** Pixels between the (?) and its bubble. */
const BUBBLE_GAP = 6;

export function HelpTip({ field, text }: { field: string; text: string }) {
  const { t } = useTranslation();
  return (
    <Hint label={t('app.helpLabel', { field })} text={text}>
      ?
    </Hint>
  );
}

/**
 * A small button showing `children` (a "?", an icon) whose bubble holds `text`; `label` names the
 * button for screen readers, which read `text` as its description.
 */
export function Hint({
  label,
  text,
  className,
  children,
}: {
  label: string;
  text: string;
  /** Added to `help-tip`, for a marker drawn differently from the (?). */
  className?: string;
  children: ReactNode;
}) {
  const tipId = useId();
  const [isOpen, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useScreenPlacement<HTMLSpanElement>(isOpen, button, {
    alignment: 'center',
    gap: BUBBLE_GAP,
  });
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setOpen(false);
  };

  return (
    <span
      className={className ? `help-tip ${className}` : 'help-tip'}
      data-open={isOpen || undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={closeOnEscape}
    >
      <button
        type="button"
        ref={button}
        className="help-tip__button"
        aria-label={label}
        aria-describedby={tipId}
      >
        {children}
      </button>
      <span
        className="help-tip__bubble"
        role="tooltip"
        id={tipId}
        ref={bubble.list}
        style={bubble.placement}
      >
        {/* The width limit sits on the text: the placement's own maxWidth (the window's) replaces any
            set on the bubble itself. */}
        <span className="help-tip__text">{text}</span>
      </span>
    </span>
  );
}
