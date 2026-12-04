// Distinct values from the current visible task scope, across every result page.
import type { TaskFilterOptionsRequest } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { meQuery } from '../queries.js';
import { filterChoiceNames } from './filterChoiceNames.js';

export function useTaskFilterChoices(enabled: boolean, request: TaskFilterOptionsRequest = {}) {
  const { t } = useTranslation();
  const me = useQuery({ ...meQuery, enabled });
  const options = useQuery({
    queryKey: ['task-filter-options', request],
    queryFn: () => api.taskFilterOptions(request),
    // Keep focused choices mounted during a facet refresh, but never carry another screen's scope.
    placeholderData: (previous, query) => {
      const oldRequest = query?.queryKey[1] as TaskFilterOptionsRequest | undefined;
      const { filters: _oldFilters, ...oldScope } = oldRequest ?? {};
      const { filters: _filters, ...scope } = request;
      return JSON.stringify(oldScope) === JSON.stringify(scope) ? previous : undefined;
    },
    enabled,
  });
  const choices = options.data
    ? filterChoiceNames(options.data, { t, meId: me.data?.id ?? null })
    : {};
  return {
    choices,
    isLoading: enabled && options.isPending,
    isError: options.isError,
    retry: () => {
      void options.refetch();
    },
  };
}
