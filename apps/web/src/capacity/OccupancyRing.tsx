// A person's occupancy as a ring: the allocated hours in the centre over the capacity, and what is
// free or over below them. The ring fills up to the capacity and changes colour from 80% and
// above 100% (occupancy.ts).
import { useTranslation } from 'react-i18next';
import { capacityHours } from './format.js';
import { occupancyLevel, occupancyPercent, ringFill } from './occupancy.js';

const SIZE = 120;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function OccupancyRing({
  name,
  allocatedMinutes,
  capacityMinutes,
}: {
  name: string;
  allocatedMinutes: number;
  capacityMinutes: number;
}) {
  const { t } = useTranslation();
  const level = occupancyLevel(allocatedMinutes, capacityMinutes);
  const percent = occupancyPercent(allocatedMinutes, capacityMinutes);
  const freeMinutes = capacityMinutes - allocatedMinutes;
  const balance =
    freeMinutes < 0
      ? t('capacity.ringOver', { hours: capacityHours(-freeMinutes) })
      : t('capacity.personFree', { hours: capacityHours(freeMinutes) });
  const allocated = capacityHours(allocatedMinutes);
  const total = capacityHours(capacityMinutes);
  const label = t('capacity.ringLabel', {
    name,
    allocated,
    total,
    percent: percent === null ? '—' : `${percent}%`,
    balance,
  });
  return (
    <div className="occupancy-ring" data-level={level} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle className="occupancy-ring__track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} />
        <circle
          className="occupancy-ring__fill"
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - ringFill(allocatedMinutes, capacityMinutes))}
        />
      </svg>
      <div className="occupancy-ring__centre" aria-hidden="true">
        <strong>{allocated}</strong>
        <small>{t('capacity.ringOf', { total })}</small>
        <small className="occupancy-ring__balance">{balance}</small>
      </div>
    </div>
  );
}
