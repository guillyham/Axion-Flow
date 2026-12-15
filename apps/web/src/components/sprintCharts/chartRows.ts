// The rows each chart of "Gráficos do sprint" draws, read from `GET /boards/:id/charts` in the unit
// the person picked: hours of estimate or tasks. Days come as `YYYY-MM-DD` in the company's time
// zone and are labelled day/month; the days still to come carry only the ideal line.
import type { BoardChartsResponse, WorkAmount } from '@rr/shared';

export type ChartUnit = 'hours' | 'tasks';

/** The five charts, in the dialog's order (spec §16, "Charts appear automatically on the board"). */
export const SPRINT_CHARTS = [
  'burndown',
  'burnup',
  'scopeChurn',
  'cumulativeFlow',
  'cycleTime',
] as const;
export type SprintChart = (typeof SPRINT_CHARTS)[number];

/** How tall each chart is drawn, in pixels; its placeholder while it comes is as tall. */
export const CHART_HEIGHT = 190;

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** An amount in the chosen unit: whole tasks, or hours to one decimal. */
export function amountIn(amount: { tasks: number; minutes: number }, unit: ChartUnit): number {
  return unit === 'tasks' ? roundToTenth(amount.tasks) : roundToTenth(amount.minutes / 60);
}

/** `2026-11-02` → `02/11`. */
export function dayLabel(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** A value of the actual series, or null on a day still to come. */
function actualIn(amount: WorkAmount | undefined, unit: ChartUnit): number | null {
  return amount === undefined ? null : amountIn(amount, unit);
}

export function burndownRows(charts: BoardChartsResponse, unit: ChartUnit) {
  return charts.days.map((day) => ({
    day: day.day,
    label: dayLabel(day.day),
    ideal: day.ideal ? amountIn(day.ideal, unit) : null,
    remaining: actualIn(day.actual?.remaining, unit),
  }));
}

export function burnupRows(charts: BoardChartsResponse, unit: ChartUnit) {
  return charts.days.map((day) => ({
    day: day.day,
    label: dayLabel(day.day),
    done: actualIn(day.actual?.done, unit),
    scope: actualIn(day.actual?.scope, unit),
  }));
}

/** Added work above the axis, removed work below it (as a negative number). */
export function churnRows(charts: BoardChartsResponse, unit: ChartUnit) {
  return charts.days.map((day) => ({
    day: day.day,
    label: dayLabel(day.day),
    added: actualIn(day.actual?.added, unit),
    removed: day.actual ? -amountIn(day.actual.removed, unit) : null,
  }));
}

/** A band of the cumulative flow: a column of the board, or the unrecorded one. */
export type FlowBand = {
  key: string;
  name: string;
  isDone: boolean;
  isUnrecorded: boolean;
};

/**
 * The bands bottom to top: done columns first (delivered work grows from the bottom, the usual
 * cumulative flow), then the others from the last column back to the first, then the unrecorded
 * band when any task ever sat in it. `name` of the unrecorded band is empty: the dialog names it.
 */
export function flowBands(charts: BoardChartsResponse): FlowBand[] {
  const columns = charts.stages.map((stage, index) => ({
    key: `stage-${index}`,
    name: stage.name,
    isDone: stage.timeBehaviour === 'done',
    isUnrecorded: false,
  }));
  const done = columns.filter((band) => band.isDone);
  const open = columns.filter((band) => !band.isDone).reverse();
  const unrecordedIndex = charts.stages.length;
  const hasUnrecorded = charts.days.some(
    (day) => (day.actual?.byStage[unrecordedIndex]?.tasks ?? 0) > 0,
  );
  const unrecorded = {
    key: `stage-${unrecordedIndex}`,
    name: '',
    isDone: false,
    isUnrecorded: true,
  };
  return [...done, ...open, ...(hasUnrecorded ? [unrecorded] : [])];
}

/**
 * One row per day, a value per band under the band's key; the days still to come have none, so
 * every chart of the dialog shares the same days along the bottom.
 */
export function flowRows(charts: BoardChartsResponse, unit: ChartUnit, bands: FlowBand[]) {
  return charts.days.map((day) => {
    const row: Record<string, string | number | null> = { day: day.day, label: dayLabel(day.day) };
    for (const band of bands) {
      const index = Number(band.key.slice('stage-'.length));
      row[band.key] = actualIn(day.actual?.byStage[index], unit);
    }
    return row;
  });
}

/** One dot per delivered task: when it was delivered, and its cycle time in days. */
export function cycleRows(charts: BoardChartsResponse) {
  return charts.cycleTimes.map((cycle) => ({
    deliveredAt: Date.parse(cycle.deliveredAt),
    days: roundToTenth(cycle.hours / 24),
    number: cycle.number,
    title: cycle.title,
  }));
}
