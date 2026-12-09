// One labelled line of the task's summary (TaskSummary.tsx): the label, the value, and the button
// that changes it last. A group named by its label, so a screen reader reads "Projeto, …".
import { useId, type ReactNode } from 'react';

/** A labelled line of the summary (a group named by its label), with its change button last. */
export function SummaryRow({
  label,
  change,
  children,
}: {
  label: string;
  change?: ReactNode;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    <div className="task-summary__row" role="group" aria-labelledby={labelId}>
      <span className="task-summary__label" id={labelId}>
        {label}
      </span>
      <div className="task-summary__value">{children}</div>
      {change}
    </div>
  );
}
