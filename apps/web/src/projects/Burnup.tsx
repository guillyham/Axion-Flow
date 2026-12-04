// The project page's small Burnup (Estatísticas): two areas over the project's days, all of its
// tasks behind and the delivered ones in front. Plain SVG on purpose: it
// is one small chart, and the board's sprint charts have their own place. The figures are in the
// chart's accessible name and its tooltip, so the picture is not the only way to read them.
import type { BurnupPoint } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatDay } from '../lists/listDates.js';

const WIDTH = 320;
const HEIGHT = 96;

/** The SVG path of an area under `values`, scaled to the chart. */
export function areaPath(values: readonly number[], highest: number): string {
  if (values.length === 0 || highest <= 0) return '';
  const stepX = values.length === 1 ? 0 : WIDTH / (values.length - 1);
  const y = (value: number) => HEIGHT - (value / highest) * HEIGHT;
  const line = values.map(
    (value, index) => `L${(index * stepX).toFixed(1)},${y(value).toFixed(1)}`,
  );
  const lastX = values.length === 1 ? WIDTH : (values.length - 1) * stepX;
  return `M0,${HEIGHT} ${line.join(' ')} L${lastX.toFixed(1)},${HEIGHT} Z`;
}

export function Burnup({ points }: { points: readonly BurnupPoint[] }) {
  const { t } = useTranslation();
  const last = points.at(-1);
  if (!last || last.total === 0) {
    return <p className="list-muted burnup__empty">{t('projects.page.burnupEmpty')}</p>;
  }
  const highest = Math.max(...points.map((point) => point.total));
  const label = t('projects.page.burnupLabel', {
    total: last.total,
    delivered: last.delivered,
    day: formatDay(last.day),
  });
  return (
    <figure className="burnup">
      <svg
        className="burnup__chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
      >
        <title>{label}</title>
        <path
          className="burnup__total"
          d={areaPath(
            points.map((point) => point.total),
            highest,
          )}
        />
        <path
          className="burnup__delivered"
          d={areaPath(
            points.map((point) => point.delivered),
            highest,
          )}
        />
      </svg>
      <figcaption className="burnup__legend">
        <span className="burnup__key burnup__key--total">{t('projects.page.burnupTotal')}</span>
        <span className="burnup__key burnup__key--delivered">
          {t('projects.page.burnupDelivered')}
        </span>
      </figcaption>
    </figure>
  );
}
