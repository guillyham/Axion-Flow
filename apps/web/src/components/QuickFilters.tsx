// Immediate list controls stay in the toolbar; a shared reset cancels pending search drafts.
import { createContext, Fragment, useContext } from 'react';
import type { ScreenFilter } from './FilterPanel.js';
export type { ScreenFilter } from './FilterPanel.js';

export const FilterResetContext = createContext(0);

export function QuickFilters({ fields }: { fields: readonly ScreenFilter[] }) {
  const reset = useContext(FilterResetContext);
  return (
    <Fragment key={reset}>
      {fields
        .filter((field) => field.quick)
        .map((field) => (
          <Fragment key={field.key}>{field.control}</Fragment>
        ))}
    </Fragment>
  );
}
