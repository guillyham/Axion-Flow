// The colour of a type or tag: the shared React picker, plus × to have no colour. Types
// imported from Runrun.it may have none, so "no colour" is a value of its own, drawn as an empty
// dashed swatch.
import { useTranslation } from 'react-i18next';
import { Close } from '../components/icons.js';
import { ColorPicker } from '../components/ColorPicker.js';

export function ColorField({
  value,
  onChange,
  label,
  clearLabel,
}: {
  value: string | null;
  onChange: (color: string | null) => void;
  /** The picker's accessible name, like "Cor de Revisão". */
  label: string;
  clearLabel: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="color-field" data-empty={value === null || undefined}>
      <ColorPicker
        className="color-field__input"
        label={label}
        clearLabel={t('settings.noColor')}
        value={value}
        onChange={onChange}
      >
        <span className="color-field__swatch" style={{ background: value ?? undefined }} />
      </ColorPicker>
      {value !== null && (
        <button
          type="button"
          className="icon-button color-field__clear"
          aria-label={clearLabel}
          title={clearLabel}
          onClick={() => onChange(null)}
        >
          <Close />
        </button>
      )}
    </div>
  );
}

/** A small round swatch beside an item's name; an empty dashed ring when it has no colour. */
export function ColorDot({ color }: { color: string | null }) {
  return (
    <span
      className="color-dot"
      data-empty={color === null || undefined}
      style={color === null ? undefined : { background: color }}
      aria-hidden="true"
    />
  );
}
