// Every project table column contributes a correctly typed control to the shared sidebar.
import { projectDateFields, projectNumberFields, type ProjectFieldFilters } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FilterField } from '../components/FilterField.js';
import type { ScreenFilter } from '../components/FilterPanel.js';
import { ListFilter } from '../lists/ListControls.js';
import { clientsQuery } from '../queries.js';
import { ProjectRangeFilter } from './ProjectRangeFilter.js';

export function useProjectFilterFields(
  filters: ProjectFieldFilters,
  onChange: (filters: ProjectFieldFilters) => void,
): ScreenFilter[] {
  const { t } = useTranslation();
  const clients = useQuery(clientsQuery).data ?? [];
  return [
    {
      key: 'visibility',
      label: t('projects.column.visibility'),
      active: filters.visibility !== undefined,
      control: (
        <ListFilter
          label={t('projects.column.visibility')}
          value={filters.visibility ?? 'all'}
          options={[
            { value: 'all', label: t('projects.fieldFilters.any') },
            { value: 'everyone', label: t('projects.visibleToEveryone') },
            { value: 'selected', label: t('projects.selectedPeople') },
          ]}
          onChange={(visibility) => {
            const next = { ...filters };
            if (visibility === 'all') delete next.visibility;
            else next.visibility = visibility;
            onChange(next);
          }}
        />
      ),
    },
    {
      key: 'client',
      label: t('projects.column.client'),
      active: !!filters.clientIds?.length,
      control: (
        <FilterField
          label={t('projects.column.client')}
          anyLabel={t('filters.any.client')}
          choices={clients}
          selectedIds={filters.clientIds ?? []}
          multiple
          onChange={(clientIds) => onChange({ ...filters, clientIds })}
        />
      ),
    },
    ...projectDateFields.map((key): ScreenFilter => ({
      key,
      label: t(`projects.column.${key}`),
      active: Object.values(filters.dates?.[key] ?? {}).some((value) => value !== undefined),
      control: (
        <ProjectRangeFilter
          label={t(`projects.column.${key}`)}
          kind="date"
          value={filters.dates?.[key] ?? {}}
          nullable={key !== 'createdAt'}
          onChange={(range) => onChange({ ...filters, dates: { ...filters.dates, [key]: range } })}
        />
      ),
    })),
    ...projectNumberFields.map((key): ScreenFilter => ({
      key,
      label: t(`projects.column.${key}`),
      active: Object.values(filters.numbers?.[key] ?? {}).some((value) => value !== undefined),
      control: (
        <ProjectRangeFilter
          label={t(`projects.column.${key}`)}
          kind="number"
          value={filters.numbers?.[key] ?? {}}
          nullable={key === 'daysLate' || key === 'hoursProgress' || key === 'tasksProgress'}
          unit={
            ['activity', 'workedHours', 'remainingHours', 'totalHours'].includes(key)
              ? t('projects.fieldFilters.hours')
              : undefined
          }
          onChange={(range) =>
            onChange({ ...filters, numbers: { ...filters.numbers, [key]: range } })
          }
        />
      ),
    })),
  ];
}
