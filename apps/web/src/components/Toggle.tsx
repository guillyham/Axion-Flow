// An on/off option drawn as a switch (owner request 2026-12-03: "toggles are much cleaner" than
// checkboxes). It is a real <input type="checkbox" role="switch">, so Space toggles it, a click on
// its text does too, and screen readers announce "switch, on/off". The track and knob share the
// `.switch` look of Configurações › Perfis (profiles.dc.html), so every switch in the app matches.
//
// Use it for settings-style choices (show archived, sprint on/off, also post on the main task).
// Choosing items from a list (cards, rows, people, types) stays a checkbox.
import type { ReactNode } from 'react';

export function Toggle({
  checked,
  onChange,
  children,
  disabled,
  title,
  ariaLabel,
  className,
}: {
  checked: boolean;
  onChange: (isOn: boolean) => void;
  /** The visible text beside the switch; leave it out only with `ariaLabel`. */
  children?: ReactNode;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const classes = className ? `toggle ${className}` : 'toggle';
  return (
    <label className={classes} title={title}>
      <input
        type="checkbox"
        role="switch"
        className="toggle__input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch toggle__track" aria-hidden="true">
        <span className="switch__knob" />
      </span>
      {children !== undefined && <span className="toggle__text">{children}</span>}
    </label>
  );
}
