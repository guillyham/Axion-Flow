// What a sprint chart says when hovered: the day, and each series' value on it in the chosen unit.
// Recharts draws its own white box by default; this one takes the theme's popover colours.
import type { ReactNode } from 'react';

/** One series' value under the pointer, as Recharts hands it to a tooltip. */
type TooltipEntry = {
  name?: string | number;
  value?: number | string | readonly (number | string)[];
  color?: string;
  dataKey?: string | number | ((row: never) => unknown);
};

export type ChartTooltipProps = {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: string | number;
};

/** The box itself: a heading line and the lines under it. */
export function TooltipBox({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <div className="chart-tooltip" role="status">
      <p className="chart-tooltip__heading">{heading}</p>
      <ul className="chart-tooltip__lines">{children}</ul>
    </div>
  );
}

/** A tooltip listing every series under the pointer; `format` writes a value in the unit. */
export function SeriesTooltip({
  active,
  payload,
  label,
  format,
}: ChartTooltipProps & { format: (value: number) => string }) {
  const entries = (payload ?? []).filter((entry) => typeof entry.value === 'number');
  if (!active || entries.length === 0) return null;
  return (
    <TooltipBox heading={label}>
      {entries.map((entry) => (
        <li key={String(entry.name)} className="chart-tooltip__line">
          <span className="chart-tooltip__swatch" style={{ background: entry.color }} />
          {entry.name}: <strong>{format(Math.abs(entry.value as number))}</strong>
        </li>
      ))}
    </TooltipBox>
  );
}
