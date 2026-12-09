// What the board's cards read from the board without passing it down as props (so their memoised
// content is not drawn again for it): the fields they show (useCardFields.ts) and whose type and
// tags are collapsed (useColumnLabels.tsx).
import type { ReactNode } from 'react';
import type { CardFields } from './cardFields.js';
import { CardFieldsContext } from './useCardFields.js';
import { ColumnLabelsProvider } from './useColumnLabels.js';

export function BoardCardContexts({
  fields,
  children,
}: {
  fields: CardFields;
  children: ReactNode;
}) {
  return (
    <CardFieldsContext.Provider value={fields}>
      <ColumnLabelsProvider>{children}</ColumnLabelsProvider>
    </CardFieldsContext.Provider>
  );
}
