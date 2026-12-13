// The boxes of a destination's settings in Configurações › Backup (S3Fields.tsx, SftpFields.tsx):
// a label above its box, as in the E-mail tab, and a plain text box that never autocompletes or
// spell-checks (addresses, names and keys are not words).
import type { ReactNode } from 'react';

/** A label above its box; `wide` boxes take a whole row. */
export function Field({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`stacked-field backup-field${wide ? ' backup-field--wide' : ''}`}>
      <span className="stacked-field__label">{label}</span>
      {children}
    </label>
  );
}

export function TextBox({
  value,
  placeholder,
  numeric,
  onChange,
}: {
  value: string;
  placeholder?: string;
  numeric?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <input
      className="input"
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      inputMode={numeric ? 'numeric' : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
