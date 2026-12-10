// Equipes › Capacidade: a compact bar of allocated hours against the hours a person has in the
// period (their running sprints, or else the current week), with the free hours as the rest and
// any overload in the warning colour, or the person's time off in the period when they have some
// (owner, 2026-12-09). The bar is a button that opens the person's capacity dialog; the whole cell
// is its click area (CapacityMeter.tsx).
import type { PersonCapacity } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CapacityDialog } from './CapacityDialog.js';
import { capacityBar, isAwayAllPeriod, type CapacityBarState } from './capacityBarParts.js';
import { CapacityMeter, timeOffText, usePeriodLabel } from './CapacityMeter.js';
import { capacityHours } from './format.js';
import './capacity.css';

/** One person's Capacidade cell. */
export function PersonCapacityBar({
  userId,
  userName,
  capacity,
}: {
  userId: string;
  userName: string;
  capacity: PersonCapacity | null;
}) {
  const [open, setOpen] = useState(false);
  const state = capacityBar(capacity);
  if (state.kind === 'none' || !capacity) return null;

  return (
    <>
      <div className="capacity-cell">
        <CapacityCellContent
          capacity={capacity}
          state={state}
          userName={userName}
          onOpen={() => setOpen(true)}
        />
      </div>
      {open && (
        <CapacityDialog userId={userId} userName={userName} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function CapacityCellContent({
  capacity,
  state,
  userName,
  onOpen,
}: {
  capacity: PersonCapacity;
  state: Extract<CapacityBarState, { kind: 'balance' }>;
  userName: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const period = usePeriodLabel(capacity);

  const label = capacityLabel(state, userName, period, t);
  return (
    <span className="capacity-cell__content">
      <CapacityMeter state={state} label={label} title={period} onOpen={onOpen} />
      {/* Each row names its period: Equipes' column heading no longer does (direction B). */}
      <span className="capacity-cell__period" aria-hidden="true">
        {capacity.period === 'sprint' ? capacity.sprintNames.join(', ') : t('capacity.currentWeek')}
      </span>
    </span>
  );
}

/** What the bar says to screen readers: the hours, then any time off; only the time off when it
 * takes the whole period, as the text shows. */
function capacityLabel(
  state: Extract<CapacityBarState, { kind: 'balance' }>,
  name: string,
  period: string,
  t: TFunction,
): string {
  if (isAwayAllPeriod(state)) {
    return t('capacity.awayLabel', { name, period, timeOff: timeOffText(state.timeOff, t) });
  }
  const hoursLabel = t(state.overMinutes > 0 ? 'capacity.barOverLabel' : 'capacity.barFreeLabel', {
    name,
    period,
    allocated: capacityHours(state.allocatedMinutes),
    total: capacityHours(state.capacityMinutes),
    free: capacityHours(state.freeMinutes),
    over: capacityHours(state.overMinutes),
  });
  if (state.timeOff.length === 0) return hoursLabel;
  return t('capacity.withTimeOff', { label: hoursLabel, timeOff: timeOffText(state.timeOff, t) });
}
