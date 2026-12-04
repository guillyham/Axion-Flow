// The board's ⚠ on the tab strip (board.dc.html): how many tasks need attention, and, while the
// pointer is over it or it has focus, the count by reason (Urgentes, Atrasadas, Bloqueadas). The
// server counts them (board/boardAlerts.ts). A count of 0 shows as 0, the way the prototype shows
// any count, but in the strip's plain look: red is for a board that has something to look at.
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { alertTotal, type BoardAlerts } from '../board/boardAlerts.js';
import { useBoardAlerts } from '../board/useBoardAlerts.js';
import { Warning } from './icons.js';
import { useScreenPlacement } from './useScreenPlacement.js';

const REASONS: readonly (keyof BoardAlerts)[] = ['urgent', 'late', 'blocked'];

export function BoardAlertsButton({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Touching the button (gap 0), so the pointer can move onto the panel without leaving the hover.
  const tooltip = useScreenPlacement(open, button, { gap: 0 });
  const alerts = useBoardAlerts(boardId);
  const total = alertTotal(alerts);
  const label = t('boardAlerts.label', {
    urgent: alerts.urgent,
    late: alerts.late,
    blocked: alerts.blocked,
  });

  return (
    <div
      className="board-alerts"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={button}
        type="button"
        className={total > 0 ? 'board-alerts__button' : 'board-alerts__button is-calm'}
        aria-label={label}
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        <Warning />
        {total}
      </button>
      {open && (
        <div
          className="board-alerts__tooltip"
          role="tooltip"
          id={tooltipId}
          ref={tooltip.list}
          style={tooltip.placement}
        >
          <div className="board-alerts__panel">
            <div className="board-alerts__heading">{t('boardAlerts.heading')}</div>
            {REASONS.map((reason) => (
              <div key={reason} className="board-alerts__row">
                <span
                  className={`board-alerts__dot board-alerts__dot--${reason}`}
                  aria-hidden="true"
                />
                {t(`boardAlerts.${reason}`)}
                <span className="board-alerts__count">{alerts[reason]}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
