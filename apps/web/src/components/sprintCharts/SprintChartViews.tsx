// The five charts of "Gráficos do sprint", drawn with Recharts (MIT). Each takes the API's answer
// and the unit the person picked, turns it into rows (chartRows.ts) and draws it in the theme's
// chart colours (styles/tokens.css, `--color-chart-*`), so it reads in dark and light alike.
import type { BoardChartsResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SeriesTooltip, TooltipBox, type ChartTooltipProps } from './ChartTooltip.js';
import {
  burndownRows,
  burnupRows,
  churnRows,
  cycleRows,
  flowBands,
  flowRows,
  CHART_HEIGHT,
  type ChartUnit,
  type SprintChart,
} from './chartRows.js';

type ChartProps = { charts: BoardChartsResponse; unit: ChartUnit };

const AXIS_TICK = { fill: 'var(--color-chart-axis)', fontSize: 11 };
const LEGEND_STYLE = { fontSize: 12 };
const GRID = <CartesianGrid stroke="var(--color-chart-grid)" vertical={false} />;
const BAND_COLOURS = [1, 2, 3, 4, 5, 6].map((n) => `var(--color-chart-band-${n})`);
/** Small dots on the actual series: on a sprint's first day there is one point and no line yet. */
const DAY_DOT = { r: 2 };

/**
 * The count that picks a value's plural form. pt-BR puts every number from 0 up to (not
 * including) 2 in the singular, so "1,5 tarefa" would read wrong: a fraction always reads plural.
 */
function pluralCount(value: number): number {
  return Number.isInteger(value) ? value : 2;
}

/** Writes a value in the chosen unit: "3,5 h" or "2 tarefas". */
function useUnitFormat(unit: ChartUnit): (value: number) => string {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  return (value) =>
    unit === 'hours'
      ? t('sprintCharts.hoursValue', { value: number.format(value) })
      : t('sprintCharts.tasksValue', { count: pluralCount(value), value: number.format(value) });
}

function DayAxes() {
  return (
    <>
      <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} minTickGap={12} />
      <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={36} allowDecimals />
    </>
  );
}

export function BurndownChart({ charts, unit }: ChartProps) {
  const { t } = useTranslation();
  const format = useUnitFormat(unit);
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <LineChart data={burndownRows(charts, unit)}>
        {GRID}
        {DayAxes()}
        <Tooltip
          content={(props: ChartTooltipProps) => <SeriesTooltip {...props} format={format} />}
        />
        <Legend wrapperStyle={LEGEND_STYLE} />
        <Line
          name={t('sprintCharts.series.ideal')}
          dataKey="ideal"
          stroke="var(--color-chart-ideal)"
          strokeDasharray="5 4"
          dot={false}
          isAnimationActive={false}
        />
        <Line
          name={t('sprintCharts.series.remaining')}
          dataKey="remaining"
          stroke="var(--color-chart-remaining)"
          strokeWidth={2}
          dot={DAY_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function BurnupChart({ charts, unit }: ChartProps) {
  const { t } = useTranslation();
  const format = useUnitFormat(unit);
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <AreaChart data={burnupRows(charts, unit)}>
        {GRID}
        {DayAxes()}
        <Tooltip
          content={(props: ChartTooltipProps) => <SeriesTooltip {...props} format={format} />}
        />
        <Legend wrapperStyle={LEGEND_STYLE} />
        <Area
          name={t('sprintCharts.series.scope')}
          dataKey="scope"
          stroke="var(--color-chart-scope)"
          fill="var(--color-chart-scope)"
          fillOpacity={0.15}
          dot={DAY_DOT}
          isAnimationActive={false}
        />
        <Area
          name={t('sprintCharts.series.done')}
          dataKey="done"
          stroke="var(--color-chart-done)"
          fill="var(--color-chart-done)"
          fillOpacity={0.35}
          dot={DAY_DOT}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function ScopeChurnChart({ charts, unit }: ChartProps) {
  const { t } = useTranslation();
  const format = useUnitFormat(unit);
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <BarChart data={churnRows(charts, unit)} stackOffset="sign">
        {GRID}
        {DayAxes()}
        <ReferenceLine y={0} stroke="var(--color-chart-axis)" />
        <Tooltip
          cursor={{ fill: 'var(--color-hover)' }}
          content={(props: ChartTooltipProps) => <SeriesTooltip {...props} format={format} />}
        />
        <Legend wrapperStyle={LEGEND_STYLE} />
        <Bar
          name={t('sprintCharts.series.added')}
          dataKey="added"
          stackId="churn"
          fill="var(--color-chart-added)"
          isAnimationActive={false}
        />
        <Bar
          name={t('sprintCharts.series.removed')}
          dataKey="removed"
          stackId="churn"
          fill="var(--color-chart-removed)"
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A band's colour: green for done columns, muted for the unrecorded one, else the next of six. */
function bandColour(band: ReturnType<typeof flowBands>[number], openIndex: number): string {
  if (band.isDone) return 'var(--color-chart-done)';
  if (band.isUnrecorded) return 'var(--color-chart-unrecorded)';
  return BAND_COLOURS[openIndex % BAND_COLOURS.length]!;
}

export function CumulativeFlowChart({ charts, unit }: ChartProps) {
  const { t } = useTranslation();
  const format = useUnitFormat(unit);
  const bands = flowBands(charts);
  let openIndex = 0;
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <AreaChart data={flowRows(charts, unit, bands)}>
        {GRID}
        {DayAxes()}
        <Tooltip
          content={(props: ChartTooltipProps) => <SeriesTooltip {...props} format={format} />}
        />
        <Legend wrapperStyle={LEGEND_STYLE} />
        {bands.map((band) => {
          const colour = bandColour(band, openIndex);
          if (!band.isDone && !band.isUnrecorded) openIndex += 1;
          return (
            <Area
              key={band.key}
              name={band.isUnrecorded ? t('sprintCharts.series.unrecorded') : band.name}
              dataKey={band.key}
              stackId="flow"
              stroke={colour}
              fill={colour}
              fillOpacity={0.45}
              dot={DAY_DOT}
              isAnimationActive={false}
            />
          );
        })}
      </AreaChart>
    </ResponsiveContainer>
  );
}

type CyclePoint = ReturnType<typeof cycleRows>[number];

function CycleTooltip({ active, payload }: ChartTooltipProps) {
  const { t, i18n } = useTranslation();
  const point = (payload?.[0] as { payload?: CyclePoint } | undefined)?.payload;
  if (!active || !point) return null;
  const days = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(
    point.days,
  );
  const deliveredDay = new Date(point.deliveredAt).toLocaleDateString(i18n.language);
  return (
    <TooltipBox heading={`#${point.number} ${point.title}`}>
      <li className="chart-tooltip__line">
        {t('sprintCharts.cycleDays', { count: pluralCount(point.days), value: days })}
      </li>
      <li className="chart-tooltip__line">
        {t('sprintCharts.deliveredOn', { day: deliveredDay })}
      </li>
    </TooltipBox>
  );
}

export function CycleTimeChart({ charts }: { charts: BoardChartsResponse }) {
  const { t, i18n } = useTranslation();
  const rows = cycleRows(charts);
  const average = charts.cycleTimeAverageHours === null ? null : charts.cycleTimeAverageHours / 24;
  const averageText = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(
    average ?? 0,
  );
  const dayOf = (at: number) =>
    new Date(at).toLocaleDateString(i18n.language, { day: '2-digit', month: '2-digit' });
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <ScatterChart>
        {GRID}
        <XAxis
          type="number"
          dataKey="deliveredAt"
          domain={['dataMin', 'dataMax']}
          tickFormatter={dayOf}
          tick={AXIS_TICK}
          tickLine={false}
          name={t('sprintCharts.series.delivered')}
        />
        <YAxis
          type="number"
          dataKey="days"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={36}
        />
        <Tooltip content={(props: ChartTooltipProps) => <CycleTooltip {...props} />} />
        {average !== null && (
          <ReferenceLine
            y={average}
            stroke="var(--color-chart-average)"
            strokeDasharray="5 4"
            label={{
              value: t('sprintCharts.average', { value: averageText }),
              position: 'insideTopRight',
              fill: 'var(--color-chart-average)',
              fontSize: 11,
            }}
          />
        )}
        <Scatter
          name={t('sprintCharts.cycleTime')}
          data={rows}
          fill="var(--color-chart-remaining)"
          isAnimationActive={false}
        />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

/**
 * One chart by its name. The dialog (SprintChartsDialog.tsx) loads this file, and Recharts with
 * it, only when someone opens the charts: Recharts is a fifth of the app's size.
 */
export function SprintChartBody({ chart, charts, unit }: ChartProps & { chart: SprintChart }) {
  switch (chart) {
    case 'burndown':
      return <BurndownChart charts={charts} unit={unit} />;
    case 'burnup':
      return <BurnupChart charts={charts} unit={unit} />;
    case 'scopeChurn':
      return <ScopeChurnChart charts={charts} unit={unit} />;
    case 'cumulativeFlow':
      return <CumulativeFlowChart charts={charts} unit={unit} />;
    case 'cycleTime':
      return <CycleTimeChart charts={charts} />;
  }
}
