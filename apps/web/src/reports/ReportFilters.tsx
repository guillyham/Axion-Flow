// The dedicated report form preserves the reference's filter groups and cascading project choice.
import type { ReportFilters, ReportOptions } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../components/SearchPicker.js';
import { periodDates, reportPeriods, type ReportPeriod } from './period.js';

export type TimesheetFormat = 'screen' | 'xlsx' | 'pdf';
type Props = {
  options: ReportOptions;
  filters: ReportFilters;
  onChange: (value: ReportFilters) => void;
  period: ReportPeriod;
  onPeriod: (value: ReportPeriod) => void;
  timesheet: boolean;
  format: TimesheetFormat;
  onFormat: (value: TimesheetFormat) => void;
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
            <select id="report-subgroup" disabled>
              <option>{t('reports.allSubgroups')}</option>
            </select>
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
        <div className="reports__period">
          <label className="reports__field">
            {t('reports.period')}
            <select
              value={period}
              onChange={(event) => {
                const value = event.target.value as ReportPeriod;
                onPeriod(value);
                if (value !== 'custom')
                  onChange({ ...filters, ...periodDates(value, options.today) });
              }}
            >
              {reportPeriods.map((value) => (
                <option value={value} key={value}>
                  {t(`reports.periods.${value}`)}
                </option>
              ))}
            </select>
          </label>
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
        </div>
        <div className="reports__actions">
          <button
            className="button button--quiet"
            type="button"
            onClick={() => {
              onPeriod('last7');
              onChange({ ...periodDates('last7', options.today), tagIds: [] });
            }}
          >
            {t('reports.clear')}
          </button>
          {timesheet && (
            <label className="reports__field">
              {t('reports.format')}
              <select
                value={format}
                onChange={(event) => onFormat(event.target.value as TimesheetFormat)}
              >
                <option value="screen">{t('reports.onScreen')}</option>
                <option value="xlsx">{t('reports.excel')}</option>
                <option value="pdf">{t('reports.pdf')}</option>
              </select>
            </label>
          )}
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
