// One numbered step of a rule editor on the board's Automações, in the look of the Eu › Automações
// builder (owner request 2026-12-03): its number in a circle, its name and a short hint, then what
// it holds. The classes are the builder's own (personal-automations.css), so both look the same.
import type { ReactNode } from 'react';

export function BuilderStep({
  number,
  title,
  hint,
  tone,
  children,
}: {
  number: number;
  title: string;
  hint: string;
  /** Quando is blue and Então green, as in the builder; Se stays neutral. */
  tone?: 'when' | 'then';
  children: ReactNode;
}) {
  const classes = tone
    ? `personal-automations__step personal-automations__step--${tone}`
    : 'personal-automations__step';
  return (
    <li className={classes}>
      <span className="personal-automations__step-number" aria-hidden="true">
        {number}
      </span>
      <div className="personal-automations__step-body">
        <h3>
          {title} <span>{hint}</span>
        </h3>
        {children}
      </div>
    </li>
  );
}
