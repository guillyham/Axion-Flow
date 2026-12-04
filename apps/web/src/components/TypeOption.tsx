// One task type in a searchable list (the new-task form's Tipo, the task screen's type picker,
// Criar em outro quadro): a bar in the type's colour, its name and its standard effort.
import type { TaskTypeResponse } from '@rr/shared';
import { formatPaddedHours } from '../time/durationText.js';

export function TypeOption({ type }: { type: TaskTypeResponse }) {
  return (
    <>
      {type.color !== null && (
        <span
          className="search-picker__bar"
          style={{ background: type.color }}
          aria-hidden="true"
        />
      )}
      <span className="search-picker__name">{type.name}</span>
      {type.standardEffortMinutes !== null && (
        <span className="search-picker__note">
          {formatPaddedHours(type.standardEffortMinutes * 60)}
        </span>
      )}
    </>
  );
}
