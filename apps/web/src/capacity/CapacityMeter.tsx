// The capacity bar itself (allocated against available, free or overload as the rest) and the
// label of the period it covers; shared by the Equipes cell and the person's capacity dialog.
import type { PersonCapacity } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import type { CapacityBarState } from './capacityBarParts.js';
import { capacityDate, capacityHours } from './format.js';

/** "Semana atual" or the sprint names, with the dates when there is one period. */
export function usePeriodLabel(capacity: PersonCapacity) {
  const { t } = useTranslation();
  const name =
    capacity.period === 'week' ? t('capacity.currentWeek') : capacity.sprintNames.join(', ');
  if (!capacity.startsOn || !capacity.endsOn) return name;
  return t('capacity.periodDates', {
    period: name,
    startsOn: capacityDate(capacity.startsOn),
    endsOn: capacityDate(capacity.endsOn),
  });
}

/** The bar and its text, without the button; read out through its role="img" label. */
export function CapacityMeter({
  state,
  label,
}: {
  state: Extract<CapacityBarState, { kind: 'balance' }>;
  label: string;
}) {
  const { t } = useTranslation();
  const isOver = state.overMinutes > 0;
  const text = t(isOver ? 'capacity.barOver' : 'capacity.barFree', {
    allocated: capacityHours(state.allocatedMinutes),
    total: capacityHours(state.capacityMinutes),
    free: capacityHours(state.freeMinutes),
    over: capacityHours(state.overMinutes),
  });
  return (
    <span className="capacity-bar" data-over={isOver}>
      <span className="capacity-bar__track" role="img" aria-label={label}>
        <span className="capacity-bar__within" style={{ width: `${state.withinPercent}%` }} />
        {isOver && (
          <span className="capacity-bar__over" style={{ width: `${state.overPercent}%` }} />
        )}
      </span>
      <span className="capacity-bar__text" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}
