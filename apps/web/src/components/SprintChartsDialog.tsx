// "Gráficos do sprint" (board.dc.html's chart button on the tab strip; spec §16, "Charts appear
// automatically on the board"): burndown, burnup, scope churn, cumulative flow and cycle time for
// the board's sprint, in a modal over the board. The numbers come from `GET /boards/:id/charts`,
// computed from the task history; they reload live with the board (its query sits under the
// board's key). Horas / Tarefas switches the unit; it opens in hours when the
// board's tasks have estimates.
import type { BoardChartsResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { boardChartsQuery } from '../queries.js';
import { Close } from './icons.js';
import { SPRINT_CHARTS, type ChartUnit, type SprintChart } from './sprintCharts/chartRows.js';
import { PeriodNotes } from './sprintCharts/PeriodNotes.js';
import {
  CHART_HEIGHT,
  BurndownChart,
  BurnupChart,
  CumulativeFlowChart,
  CycleTimeChart,
  ScopeChurnChart,
} from './sprintCharts/SprintChartViews.js';
import { useModal } from './useModal.js';
import { BoardCapacitySummary } from '../capacity/BoardCapacitySummary.js';

function UnitSwitch({ unit, onChange }: { unit: ChartUnit; onChange: (unit: ChartUnit) => void }) {
  const { t } = useTranslation();
  return (
    <div className="segmented" role="group" aria-label={t('sprintCharts.unit.label')}>
      {(['hours', 'tasks'] as const).map((option) => (
        <button
          key={option}
          type="button"
          className="segmented__option"
          aria-pressed={unit === option}
          onClick={() => onChange(option)}
        >
          {t(`sprintCharts.unit.${option}`)}
        </button>
      ))}
    </div>
  );
}

/** The chart itself, or what to say instead when it has nothing to draw. */
function chartBody(chart: SprintChart, charts: BoardChartsResponse, unit: ChartUnit): ReactNode {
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

function CycleTimeNotes({ charts }: { charts: BoardChartsResponse }) {
  const { t } = useTranslation();
  if (charts.cycleTimes.length === 0) {
    return <p className="sprint-chart__empty">{t('sprintCharts.noDeliveries')}</p>;
  }
  if (charts.deliveredWithoutStart === 0) return null;
  return (
    <p className="sprint-chart__note">
      {t('sprintCharts.withoutStart', { count: charts.deliveredWithoutStart })}
    </p>
  );
}

/** A chart's card: its title and what it shows, over whatever goes in it. */
function ChartFrame({ chart, children }: { chart: SprintChart; children: ReactNode }) {
  const { t } = useTranslation();
  const descriptionId = useId();
  return (
    <section
      className="sprint-chart"
      aria-label={t(`sprintCharts.${chart}`)}
      aria-describedby={descriptionId}
      data-chart={chart}
    >
      <h3 className="sprint-chart__title">{t(`sprintCharts.${chart}`)}</h3>
      <p className="sprint-chart__description" id={descriptionId}>
        {t(`sprintCharts.describe.${chart}`)}
      </p>
      {children}
    </section>
  );
}

function ChartCard({
  chart,
  charts,
  unit,
}: {
  chart: SprintChart;
  charts: BoardChartsResponse;
  unit: ChartUnit;
}) {
  const hasNoDeliveries = chart === 'cycleTime' && charts.cycleTimes.length === 0;
  return (
    <ChartFrame chart={chart}>
      {!hasNoDeliveries && chartBody(chart, charts, unit)}
      {chart === 'cycleTime' && <CycleTimeNotes charts={charts} />}
    </ChartFrame>
  );
}

/**
 * The five cards with a grey box where each chart will be, while the history is replayed on the
 * server (owner, 2026-12-10: the dialog said only "Carregando os gráficos…" for long). The box is
 * the chart's own height, so nothing jumps when the charts come in.
 */
function ChartsPlaceholder() {
  const { t } = useTranslation();
  return (
    <div className="sprint-charts__grid" role="status" aria-label={t('sprintCharts.loading')}>
      {SPRINT_CHARTS.map((chart) => (
        <ChartFrame key={chart} chart={chart}>
          <span
            className="skeleton sprint-chart__placeholder"
            style={{ height: CHART_HEIGHT }}
            aria-hidden="true"
          />
        </ChartFrame>
      ))}
    </div>
  );
}

function ChartsContent({ boardId, unit }: { boardId: string; unit: ChartUnit | null }) {
  const { t } = useTranslation();
  const charts = useQuery(boardChartsQuery(boardId));
  if (charts.isPending) return <ChartsPlaceholder />;
  if (charts.isError) return <p className="sprint-charts__message">{t('sprintCharts.failed')}</p>;
  if (charts.data.taskCount === 0) {
    return <p className="sprint-charts__message">{t('sprintCharts.empty')}</p>;
  }
  const shownUnit = unit ?? charts.data.defaultUnit;
  return (
    <>
      <PeriodNotes charts={charts.data} unit={shownUnit} />
      <div className="sprint-charts__grid">
        {SPRINT_CHARTS.map((chart) => (
          <ChartCard key={chart} chart={chart} charts={charts.data} unit={shownUnit} />
        ))}
      </div>
    </>
  );
}

export function SprintChartsDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const charts = useQuery(boardChartsQuery(boardId));
  // Until the person picks a unit, the board's own default (hours when it has estimates).
  const [chosenUnit, setChosenUnit] = useState<ChartUnit | null>(null);
  const unit = chosenUnit ?? charts.data?.defaultUnit ?? 'tasks';

  return (
    <dialog
      ref={modal.ref}
      className="modal sprint-charts"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__header">
        <h2 className="modal__title" id={headingId}>
          {t('sprintCharts.title')}
        </h2>
        <div className="sprint-charts__tools">
          {charts.data && charts.data.taskCount > 0 && (
            <UnitSwitch unit={unit} onChange={setChosenUnit} />
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t('dialog.close')}
            title={t('dialog.close')}
            onClick={onClose}
          >
            <Close />
          </button>
        </div>
      </div>
      <div className="modal__body">
        <BoardCapacitySummary boardId={boardId} />
        <ChartsContent boardId={boardId} unit={chosenUnit} />
      </div>
    </dialog>
  );
}
