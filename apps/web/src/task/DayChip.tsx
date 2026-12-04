// One of the task's dates as the prototype shows it (task.dc.html): the day as text ("30/11, seg").
// With no date, `big` shows a quiet calendar icon in the day's own slot (owner, 2026-12-03: an
// icon instead of "Sem entrega"; the button's name still says "sem data. Definir") and `link`
// its "Definir …" line. A click opens the pt-BR day picker. `isReadOnly` (someone who may not
// edit the task) shows the day, or the same icon, without the picker.
import { useTranslation } from 'react-i18next';
import { Calendar } from '../components/icons.js';
import { useFixedMenu } from '../components/PopoverMenu.js';
import { dayChip } from './dates.js';
import { DatePicker } from './DatePicker.js';

export function DayChip({
  iso,
  field,
  emptyText,
  setText,
  pickerLabel,
  variant,
  emptyCaption,
  isReadOnly = false,
  onChange,
}: {
  iso: string | null;
  /** The date's name for the chip's label ("Entrega desejada"). */
  field: string;
  /** Shown on the `link` line when there is no date ("Definir entrega"); `big` shows the calendar. */
  emptyText: string;
  /** Shown for a set date; the day by itself when absent ("Início 25/11, qua" vs "30/11, seg"). */
  setText?: (day: string) => string;
  pickerLabel: string;
  /** `big`: the bold day under "Entrega"; `link`: the small line under it ("Definir início"). */
  variant: 'big' | 'link';
  /** A big chip's short name beside its calendar while empty ("Início"), where no heading says it. */
  emptyCaption?: string;
  isReadOnly?: boolean;
  onChange: (iso: string | null) => void;
}) {
  const { t } = useTranslation();
  // Fixed to the screen, so a scrolling side panel or a small window never cuts it.
  const popover = useFixedMenu({ alignment: 'start' });
  const day = iso === null ? null : dayChip(iso);
  const text = day === null ? emptyText : (setText?.(day) ?? day);
  const showsCalendar = day === null && variant === 'big';
  const content = showsCalendar ? <CalendarHint caption={emptyCaption} /> : text;
  // "Entrega desejada: sem data. Definir" when empty, "…: 30/11, seg. Trocar" when set.
  const label =
    day === null
      ? t('taskScreen.pickNone', { field, value: t('taskScreen.noDate') })
      : t('taskScreen.pick', { field, value: day });

  const pick = (picked: string | null) => {
    popover.setOpen(false);
    popover.button.current?.focus();
    if (picked !== iso) onChange(picked);
  };

  if (isReadOnly) {
    return (
      <div className="day-chip">
        <span
          className={`day-chip__button day-chip__button--${variant} day-chip__button--read-only`}
          data-empty={day === null || undefined}
          aria-label={label}
        >
          {content}
        </span>
      </div>
    );
  }

  return (
    <div className="day-chip" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className={`day-chip__button day-chip__button--${variant}`}
        data-empty={day === null || undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => popover.setOpen(!popover.open)}
      >
        {content}
      </button>
      {popover.open && (
        <DatePicker
          label={pickerLabel}
          iso={iso}
          onPick={pick}
          ref={popover.list}
          style={popover.placement}
        />
      )}
    </div>
  );
}

/** The empty day's mark: a calendar, muted, in the day's own slot, and the date's name if given. */
function CalendarHint({ caption }: { caption?: string }) {
  return (
    <span className="day-chip__calendar">
      <Calendar />
      {caption}
    </span>
  );
}
