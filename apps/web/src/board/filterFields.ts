// The filter sidebar's sections and fields, in the prototype's order (board.dc.html): PESSOAS,
// ORGANIZAÇÃO, ETAPA, DATAS, TEMPO, SITUAÇÃO E CONTEÚDO. Each field is one of three kinds:
// - `list`: picks any number of values and really filters the board (filters.ts);
// - `date`: picks one window for a date and really filters the board;
// - `pending`: its data has no backend yet; its choices come from pending/board.ts.
// Labels are `filters.fields.<key>`; the "nothing picked" value is `filters.any.<any>`.
import { foldedForSearch } from '@rr/shared';
import type { PendingFilterField } from '../pending/board.js';
import type { DateField, ListField } from './filters.js';

export type AnyLabel =
  | 'board'
  | 'urgency'
  | 'person'
  | 'project'
  | 'client'
  | 'type'
  | 'tag'
  | 'column'
  | 'timer'
  | 'origin'
  | 'requirements'
  | 'date'
  | 'duration'
  | 'versusEstimate'
  | 'adjustments'
  | 'situation'
  | 'subtasks'
  | 'attachments'
  | 'changelog';

export type FilterFieldSpec =
  | { kind: 'list'; key: ListField; any: AnyLabel }
  | { kind: 'date'; key: DateField; any: 'date' }
  | { kind: 'pending'; key: PendingFilterField; any: AnyLabel };

export type SectionId = 'people' | 'organisation' | 'stage' | 'dates' | 'time' | 'situation';

export type FilterSection = { id: SectionId; fields: readonly FilterFieldSpec[] };

const date = (key: DateField): FilterFieldSpec => ({ kind: 'date', key, any: 'date' });

export const FILTER_SECTIONS: readonly FilterSection[] = [
  {
    id: 'people',
    fields: [
      { kind: 'list', key: 'assigneeIds', any: 'person' },
      { kind: 'list', key: 'creatorIds', any: 'person' },
      { kind: 'pending', key: 'reviewer', any: 'person' },
      { kind: 'list', key: 'followerIds', any: 'person' },
    ],
  },
  {
    id: 'organisation',
    fields: [
      { kind: 'list', key: 'boardIds', any: 'board' },
      { kind: 'list', key: 'projectIds', any: 'project' },
      { kind: 'list', key: 'clientIds', any: 'client' },
      { kind: 'list', key: 'typeIds', any: 'type' },
      { kind: 'list', key: 'tagIds', any: 'tag' },
    ],
  },
  {
    id: 'stage',
    fields: [
      { kind: 'list', key: 'stageIds', any: 'column' },
      { kind: 'pending', key: 'timer', any: 'timer' },
      { kind: 'pending', key: 'origin', any: 'origin' },
      { kind: 'pending', key: 'requirements', any: 'requirements' },
    ],
  },
  { id: 'dates', fields: [date('due'), date('start'), date('created'), date('updated')] },
  {
    id: 'time',
    fields: [
      { kind: 'pending', key: 'estimate', any: 'duration' },
      { kind: 'pending', key: 'worked', any: 'duration' },
      { kind: 'pending', key: 'versusEstimate', any: 'versusEstimate' },
      { kind: 'pending', key: 'adjustments', any: 'adjustments' },
    ],
  },
  {
    id: 'situation',
    fields: [
      { kind: 'list', key: 'urgentValues', any: 'urgency' },
      { kind: 'pending', key: 'situation', any: 'situation' },
      { kind: 'pending', key: 'subtasks', any: 'subtasks' },
      { kind: 'pending', key: 'attachments', any: 'attachments' },
      { kind: 'pending', key: 'changelog', any: 'changelog' },
    ],
  },
];

/** The prototype opens PESSOAS and ORGANIZAÇÃO and leaves the other sections closed. */
export const SECTIONS_OPEN_AT_FIRST: readonly SectionId[] = ['people', 'organisation'];

/** A field's name matches the "Buscar campo" text, ignoring case and accents. */
export function fieldMatches(label: string, query: string): boolean {
  return foldedForSearch(label).includes(foldedForSearch(query.trim()));
}
