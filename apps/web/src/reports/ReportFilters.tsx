// The dedicated report form preserves the reference's filter groups and cascading project choice.
// Every choice is a searchable list (SearchPicker, SelectField; owner rule 2026-12-08).
import type { ReportFilters, ReportOptions } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { SearchPicker } from '../components/SearchPicker.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { Toggle } from '../components/Toggle.js';
import { periodDates, reportPeriods, type ReportPeriod } from './period.js';

export type ReportFormat = 'screen' | 'xlsx' | 'pdf';

function periodChoices(t: TFunction): SelectChoice[] {
  return reportPeriods.map((value) => ({ value, label: t(`reports.periods.${value}`) }));
}

function formatChoices(t: TFunction): SelectChoice[] {
  return [
    { value: 'screen', label: t('reports.onScreen') },
    { value: 'xlsx', label: t('reports.excel') },
    { value: 'pdf', label: t('reports.pdf') },
  ];
}
type Props = {
  options: ReportOptions;
  filters: ReportFilters;
  onChange: (value: ReportFilters) => void;
  period: ReportPeriod;
  onPeriod: (value: ReportPeriod) => void;
  timesheet: boolean;
  /** "Agrupar tarefas", offered by the timesheet only: each task once, with its hours summed. */
  groupTasks: boolean;
  onGroupTasks: (value: boolean) => void;
  /** "Formatar coluna: Total de horas?", the timesheet's too: its hours as 2h 14m 50s. */
  formatHours: boolean;
  onFormatHours: (value: boolean) => void;
  format: ReportFormat;
  onFormat: (value: ReportFormat) => void;
  pending: boolean;
  onGenerate: () => void;
};

export function ReportFilterForm({
  options,
  filters,
  onChange,
  period,
  onPeriod,
  timesheet,
  groupTasks,
  onGroupTasks,
  formatHours,
  onFormatHours,
  format,
  onFormat,
  pending,
  onGenerate,
}: Props) {
  const { t } = useTranslation();
  const choice = (
    key: 'clientId' | 'projectId' | 'boardId' | 'teamId' | 'userId',
    rows: { id: string; name: string }[],
    name: string,
    all: string,
  ) => (
    <div className="reports__field">
      <span id={`report-${key}`}>{t(`reports.${name}`)}</span>
      <SearchPicker
        label={t(`reports.${name}`)}
        labelId={`report-${key}`}
        chosenId={filters[key] ?? ''}
        sections={[{ heading: null, options: [{ id: '', name: t(`reports.${all}`) }, ...rows] }]}
        placeholder={t(`reports.${all}`)}
        searchPlaceholder={t('reports.search')}
        onPick={(value) => {
          const next = { ...filters };
          if (value) next[key] = value;
          else delete next[key];
          if (key === 'clientId') delete next.projectId;
          onChange(next);
        }}
      />
    </div>
  );
  return (
    <form
      className="reports__form"
      onSubmit={(event) => {
        event.preventDefault();
        onGenerate();
      }}
    >
      <fieldset className="reports__controls" disabled={pending}>
        <div className="reports__grid">
          {choice('clientId', options.clients, 'client', 'allClients')}
          <div className="reports__field">
            <label htmlFor="report-subgroup">{t('reports.subgroup')}</label>
            {/* A placeholder until subgroups exist: it shows the only answer and cannot open. */}
            <SelectField
              id="report-subgroup"
              label={t('reports.subgroup')}
              value=""
              choices={[{ value: '', label: t('reports.allSubgroups') }]}
              onChange={() => undefined}
              disabled
            />
            <small>{t('reports.unavailable')}</small>
          </div>
          {choice(
            'projectId',
            options.projects.filter(
              (row) => !filters.clientId || row.clientId === filters.clientId,
            ),
            'project',
            'allProjects',
          )}
          {timesheet && choice('boardId', options.boards, 'board', 'allBoards')}
          <div className="reports__field reports__tags">
            <span id="report-tags">{t('reports.tags')}</span>
            <SearchPicker
              label={t('reports.tags')}
              labelId="report-tags"
              chosenId={null}
              placeholder={t('reports.chooseTags')}
              searchPlaceholder={t('reports.search')}
              sections={[
                {
                  heading: null,
                  options: options.tags.filter((row) => !filters.tagIds.includes(row.id)),
                },
              ]}
              onPick={(id) => onChange({ ...filters, tagIds: [...filters.tagIds, id] })}
            />
            <div className="reports__chips">
              {filters.tagIds.map((id) => (
                <button
                  type="button"
                  className="reports__chip"
                  key={id}
                  aria-label={t('reports.removeTag', {
                    name: options.tags.find((tag) => tag.id === id)?.name,
                  })}
                  onClick={() =>
                    onChange({ ...filters, tagIds: filters.tagIds.filter((value) => value !== id) })
                  }
                >
                  {options.tags.find((tag) => tag.id === id)?.name} ×
                </button>
              ))}
            </div>
            <small>{t('reports.tagsHint')}</small>
          </div>
        </div>
        <div className="reports__grid reports__people">
          {choice('teamId', options.teams, 'team', 'allTeams')}
          {choice('userId', options.users, 'user', 'allUsers')}
        </div>
        <div
          className={timesheet ? 'reports__period reports__period--groupable' : 'reports__period'}
        >
          <div className="reports__field">
            <label htmlFor="report-period">{t('reports.period')}</label>
            <SelectField
              id="report-period"
              label={t('reports.period')}
              value={period}
              choices={periodChoices(t)}
              onChange={(picked) => {
                const value = picked as ReportPeriod;
                onPeriod(value);
                if (value !== 'custom')
                  onChange({ ...filters, ...periodDates(value, options.today) });
              }}
            />
          </div>
          <label className="reports__field">
            {t('reports.from')}
            <input
              type="date"
              required
              max={filters.to}
              value={filters.from}
              onChange={(event) => {
                onPeriod('custom');
                onChange({ ...filters, from: event.target.value });
              }}
            />
          </label>
          <label className="reports__field">
            {t('reports.to')}
            <input
              type="date"
              required
              min={filters.from}
              value={filters.to}
              onChange={(event) => {
                onPeriod('custom');
                onChange({ ...filters, to: event.target.value });
              }}
            />
          </label>
          {timesheet && (
            <div className="reports__toggles">
              <div className="reports__toggle">
                <Toggle checked={groupTasks} onChange={onGroupTasks}>
                  {t('reports.groupTasks')}
                </Toggle>
                <HelpTip field={t('reports.groupTasks')} text={t('reports.groupTasksHelp')} />
              </div>
              <div className="reports__toggle">
                <Toggle checked={formatHours} onChange={onFormatHours}>
                  {t('reports.formatHours')}
                </Toggle>
                <HelpTip field={t('reports.formatHours')} text={t('reports.formatHoursHelp')} />
              </div>
            </div>
          )}
        </div>
        <div className="reports__actions">
          <button
            className="button button--quiet"
            type="button"
            onClick={() => {
              onPeriod('last7');
              onChange({ ...periodDates('last7', options.today), tagIds: [] });
              onGroupTasks(false);
              onFormatHours(false);
            }}
          >
            {t('reports.clear')}
          </button>
          <div className="reports__field">
            <label htmlFor="report-format">{t('reports.format')}</label>
            <SelectField
              id="report-format"
              label={t('reports.format')}
              value={format}
              choices={formatChoices(t)}
              onChange={(value) => onFormat(value as ReportFormat)}
            />
          </div>
          <button className="button" disabled={pending} type="submit">
            {t(
              pending
                ? 'reports.generating'
                : timesheet && format === 'screen'
                  ? 'reports.consult'
                  : 'reports.generate',
            )}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
