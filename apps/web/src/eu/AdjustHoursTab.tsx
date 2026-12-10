// "Ajustar horas" (eu-adj.html, spec §24): the person's tasks, filterable and searchable, each with
// the hours it has that day, + and − to add or take hours, and the change waiting to be saved.
// Only the open tasks are listed, unless "Mostrar as feitas no dia atual" is on (owner, 2026-12-10):
// then also those delivered on the day being adjusted, so hours can go on work finished that day.
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from '../components/icons.js';
import { Toggle } from '../components/Toggle.js';
import { TaskListFilters } from '../components/TaskListFilters.js';
import { NO_FILTERS, PERSON_SCOPE_FIELDS, withoutListFields } from '../board/filters.js';
import { taskFilterParams } from '../board/serverFilters.js';
import { usePagedTasks } from './usePagedTasks.js';
import { useDayTaskMinutes } from './timeData.js';
import { meQuery, projectsQuery } from '../queries.js';
import { AdjustTaskRow } from './AdjustTaskRow.js';
import type { AdjustDraft } from './adjustDraft.js';
import { ListPicker, plainGroups } from './ListPicker.js';

type Which = 'mine' | 'created';
type Order = 'due' | 'number';

export function AdjustHoursTab({
  date,
  draft,
  onChange,
}: {
  date: string;
  draft: AdjustDraft;
  onChange: (draft: AdjustDraft) => void;
}) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const projects = useQuery(projectsQuery).data ?? [];
  const counted = useDayTaskMinutes(date);
  const [which, setWhich] = useState<Which>('mine');
  const [order, setOrder] = useState<Order>('due');
  const [search, setSearch] = useState('');
  const [showDeliveredThatDay, setShowDeliveredThatDay] = useState(false);
  const [fieldFilters, setFieldFilters] = useState(NO_FILTERS);
  const [editing, setEditing] = useState<{ number: number; mode: 'add' | 'remove' } | null>(null);

  const hiddenFields = [PERSON_SCOPE_FIELDS[which]];
  const effectiveFilters = withoutListFields(fieldFilters, hiddenFields);
  // The day's deliveries join the open tasks (`deliveredOn`, the company's day on the server).
  const deliveredThatDay = showDeliveredThatDay ? { deliveredOn: date } : {};
  const filters = {
    ...taskFilterParams(effectiveFilters, { onlyMine: false, personId: me.id }, new Date()),
    ...deliveredThatDay,
  };
  // Newest first, like every order (owner decision 2026-12-09): the latest due date, or the
  // highest number, at the top.
  const page = usePagedTasks(me.id, which, 'open', search, order, filters, 'desc');
  const shown = page.tasks;

  const screenFields: ScreenFilter[] = [
    {
      key: 'which',
      quick: true,
      label: t('eu.adjust.which.label'),
      active: which !== 'mine',
      control: (
        <ListPicker
          className="eu-adjust-hours__which"
          label={t('eu.adjust.which.label')}
          value={which}
          onChange={setWhich}
          groups={plainGroups<Which>([
            { value: 'mine', label: t('eu.adjust.which.mine') },
            { value: 'created', label: t('eu.adjust.which.created') },
          ])}
        />
      ),
    },
    {
      key: 'order',
      quick: true,
      label: t('eu.adjust.sortBy.label'),
      active: false,
      control: (
        <ListPicker
          className="eu-adjust-hours__order"
          label={t('eu.adjust.sortBy.label')}
          value={order}
          onChange={setOrder}
          groups={plainGroups<Order>([
            { value: 'due', label: t('eu.adjust.sortBy.due') },
            { value: 'number', label: t('eu.adjust.sortBy.number') },
          ])}
        />
      ),
    },
    {
      key: 'search',
      quick: true,
      label: t('eu.adjust.search.label'),
      active: search.trim() !== '',
      control: (
        <label className="eu-search eu-adjust-hours__search">
          <Search />
          <input
            aria-label={t('eu.adjust.search.label')}
            placeholder={t('eu.adjust.search.placeholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      ),
    },
    {
      key: 'deliveredThatDay',
      quick: true,
      label: t('eu.adjust.deliveredThatDay'),
      active: showDeliveredThatDay,
      control: (
        <Toggle
          className="eu-adjust-hours__delivered"
          checked={showDeliveredThatDay}
          onChange={setShowDeliveredThatDay}
        >
          {t('eu.adjust.deliveredThatDay')}
        </Toggle>
      ),
    },
  ];

  return (
    <TaskListFilters
      filters={effectiveFilters}
      hiddenFields={hiddenFields}
      optionScope={{ scope: { ...page.scope, ...deliveredThatDay } }}
      onChange={setFieldFilters}
      onClear={() => {
        setFieldFilters(NO_FILTERS);
        setWhich('mine');
        setOrder('due');
        setSearch('');
        setShowDeliveredThatDay(false);
      }}
      fields={screenFields}
    >
      <div className="eu-adjust-hours">
        <div className="eu-adjust-hours__filters">
          <QuickFilters fields={screenFields} />
        </div>
        <div role="list" className="eu-adjust-hours__list">
          {shown.map((task) => (
            <AdjustTaskRow
              key={task.number}
              task={task}
              projectName={projects.find((project) => project.id === task.projectId)?.name ?? ''}
              counted={counted.get(task.number) ?? 0}
              draft={draft}
              onChange={onChange}
              editingMode={editing?.number === task.number ? editing.mode : null}
              onEdit={(mode) => setEditing(mode === null ? null : { number: task.number, mode })}
            />
          ))}
          {!page.isLoading && shown.length === 0 && (
            <p className="eu-adjust-hours__empty">{t('eu.adjust.noTasks')}</p>
          )}
          {page.isLoading && <LoadingPlaceholder />}
          {page.isError && (
            <p role="alert" className="error-text">
              {t('app.error')}
            </p>
          )}
          {page.hasMore && (
            <button type="button" className="button button--outline" onClick={page.loadMore}>
              {t('eu.deliveries.loadMore')}
            </button>
          )}
        </div>
      </div>
    </TaskListFilters>
  );
}
