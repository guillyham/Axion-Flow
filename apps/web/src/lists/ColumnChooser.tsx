// The eye over an Empresa list ("Escolher colunas"): a small panel of
// checkboxes, one per column the list can show. Each tick saves at once in the person's
// preferences (columns.ts), so the choice follows them to any browser. The name column is not in
// the panel: a list without it would show rows nobody can open.
import { useCallback, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EyeIcon } from '../components/icons.js';
import { useDismiss } from '../components/useDismiss.js';
import { withColumn } from './columns.js';

export function ColumnChooser<Column extends string>({
  every,
  shown,
  labelOf,
  onChange,
}: {
  /** The columns the panel offers, in the list's order. */
  every: readonly Column[];
  shown: readonly Column[];
  labelOf: (column: Column) => string;
  onChange: (shown: Column[]) => void;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = useCallback((byKey: boolean) => {
    setIsOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(isOpen, close);
  // The ticks follow a click at once: the saved choice comes back through the preferences a
  // moment later, and a controlled checkbox would flick back meanwhile.
  // When the saved choice changes, it wins (React's "adjust state while rendering" pattern).
  const [ticked, setTicked] = useState<readonly Column[]>(shown);
  const [savedChoice, setSavedChoice] = useState(shown.join(','));
  if (savedChoice !== shown.join(',')) {
    setSavedChoice(shown.join(','));
    setTicked(shown);
  }
  const choose = (column: Column, isShown: boolean) => {
    const next = withColumn(ticked, column, isShown, every);
    setTicked(next);
    onChange(next);
  };

  return (
    <div className="column-chooser" ref={root}>
      <button
        type="button"
        ref={button}
        className="icon-button column-chooser__button"
        aria-label={t('lists.chooseColumns')}
        title={t('lists.chooseColumns')}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={() => setIsOpen((open) => !open)}
      >
        <EyeIcon />
      </button>
      {isOpen && (
        <fieldset className="column-chooser__panel" id={panelId}>
          <legend className="column-chooser__title">{t('lists.chooseColumns')}</legend>
          {every.map((column) => (
            <label key={column} className="check column-chooser__option">
              <input
                type="checkbox"
                checked={ticked.includes(column)}
                onChange={(event) => choose(column, event.target.checked)}
              />
              {labelOf(column)}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
