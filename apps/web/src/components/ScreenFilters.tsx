// Lists without task fields share the same contextual filter panel and collapsed rail.
import { useState, type ReactNode } from 'react';
import { FilterPanel, type ScreenFilter } from './FilterPanel.js';
import { CollapsedFilters } from './FilterSidebar.js';
import { FilterResetContext } from './QuickFilters.js';

export function ScreenFilters({
  fields,
  onClear,
  children,
}: {
  fields: readonly ScreenFilter[];
  onClear: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [reset, setReset] = useState(0);
  const clear = () => {
    onClear();
    setReset((value) => value + 1);
  };
  return (
    <div className="task-list-layout">
      <div className="task-list-layout__sidebar" hidden={!open}>
        <FilterPanel fields={fields} onClear={clear} onCollapse={() => setOpen(false)} />
      </div>
      {!open && (
        <CollapsedFilters
          activeCount={fields.filter((field) => field.active).length}
          onExpand={() => setOpen(true)}
        />
      )}
      <FilterResetContext.Provider value={reset}>
        <div className="task-list-layout__content">{children}</div>
      </FilterResetContext.Provider>
    </div>
  );
}
