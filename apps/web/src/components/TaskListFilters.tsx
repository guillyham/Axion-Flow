// Task lists combine their own controls with the shared task fields, chips and date windows.
import { useState, type ReactNode } from 'react';
import {
  activeFieldCount,
  NO_FILTERS,
  withoutListFields,
  type BoardFilters,
  type ListField,
} from '../board/filters.js';
import { taskFilterParams } from '../board/serverFilters.js';
import type { TaskFilterOptionsRequest } from '@rr/shared';
import { useTaskFilterChoices } from '../board/useTaskFilterChoices.js';
import { CollapsedFilters, FilterSidebar } from './FilterSidebar.js';
import type { ScreenFilter } from './FilterPanel.js';
import { FilterResetContext } from './QuickFilters.js';

export function TaskListFilters({
  filters,
  onChange,
  fields = [],
  onClear,
  children,
  optionScope = {},
  hiddenFields = [],
}: {
  filters: BoardFilters;
  onChange: (filters: BoardFilters) => void;
  fields?: readonly ScreenFilter[];
  onClear?: () => void;
  children: ReactNode;
  optionScope?: Omit<TaskFilterOptionsRequest, 'filters'>;
  hiddenFields?: readonly ListField[];
}) {
  const [open, setOpen] = useState(false);
  const [reset, setReset] = useState(0);
  const effectiveFilters = withoutListFields(filters, hiddenFields);
  const clear = () => {
    if (onClear) onClear();
    else onChange(NO_FILTERS);
    setReset((value) => value + 1);
  };
  const lookup = useTaskFilterChoices(open, {
    ...optionScope,
    filters: taskFilterParams(effectiveFilters, { onlyMine: false, personId: '' }, new Date()),
  });
  return (
    <div className="task-list-layout">
      <div className="task-list-layout__sidebar" hidden={!open}>
        <FilterSidebar
          filters={effectiveFilters}
          hiddenFields={hiddenFields}
          choices={lookup.choices}
          loadingChoices={lookup.isLoading}
          choicesError={lookup.isError}
          onRetryChoices={lookup.retry}
          onChange={onChange}
          fields={fields}
          onClear={clear}
          onCollapse={() => setOpen(false)}
        />
      </div>
      {!open && (
        <CollapsedFilters
          activeCount={
            activeFieldCount(effectiveFilters) + fields.filter((field) => field.active).length
          }
          onExpand={() => setOpen(true)}
        />
      )}
      <FilterResetContext.Provider value={reset}>
        <div className="task-list-layout__content">{children}</div>
      </FilterResetContext.Provider>
    </div>
  );
}
