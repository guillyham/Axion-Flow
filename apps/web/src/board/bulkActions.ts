// The bulk actions of the selection bar and the column menu (spec §27), each one entry here: its
// label, and how what the person picked becomes the `action` of `POST /tasks/bulk`. The three
// "Datas" entries are one API action (`setDates`) that differ in which dates they set.
//
// `setType` (the grid icon) and `setUrgent` (the square icon) are still to confirm with the user
// (§27). Each is one entry here and one button in SelectionBar, so changing or dropping one
// touches only those lines.
import type { BulkTaskAction } from '@rr/shared';

export type BulkActionId =
  | 'deliver'
  | 'move'
  | 'addAssignees'
  | 'removeAssignees'
  | 'clearAssignees'
  | 'setStartDate'
  | 'setDueDate'
  | 'setBothDates'
  | 'setProject'
  | 'setType'
  | 'setUrgent'
  | 'delete';

/** Every action, in the order the column menu lists them. Labels: `bulk.<id>.label`. */
export const BULK_ACTIONS: readonly BulkActionId[] = [
  'deliver',
  'move',
  'addAssignees',
  'removeAssignees',
  'clearAssignees',
  'setStartDate',
  'setDueDate',
  'setBothDates',
  'setProject',
  'setType',
  'setUrgent',
  'delete',
];

/** The "Alocados ›" and "Datas ›" groups of the selection bar. */
export const ASSIGNEE_ACTIONS: readonly BulkActionId[] = [
  'addAssignees',
  'removeAssignees',
  'clearAssignees',
];
export const DATE_ACTIONS: readonly BulkActionId[] = ['setStartDate', 'setDueDate', 'setBothDates'];

/** Which date fields each "Datas" action shows. */
export const DATE_FIELDS: Partial<Record<BulkActionId, { start: boolean; due: boolean }>> = {
  setStartDate: { start: true, due: false },
  setDueDate: { start: false, due: true },
  setBothDates: { start: true, due: true },
};

/** What the action's dialog asks for. `null` ids and dates mean "none" (clears it). */
export type BulkInput = {
  boardId: string;
  stageId: string;
  userIds: readonly string[];
  desiredStartAt: string | null;
  desiredDueAt: string | null;
  projectId: string | null;
  typeId: string | null;
  isUrgent: boolean;
};

export const emptyBulkInput: BulkInput = {
  boardId: '',
  stageId: '',
  userIds: [],
  desiredStartAt: null,
  desiredDueAt: null,
  projectId: null,
  typeId: null,
  isUrgent: true,
};

export function bulkActionBody(id: BulkActionId, input: BulkInput): BulkTaskAction {
  switch (id) {
    case 'deliver':
    case 'clearAssignees':
    case 'delete':
      return { kind: id };
    case 'move':
      return { kind: 'move', boardId: input.boardId, stageId: input.stageId };
    case 'addAssignees':
    case 'removeAssignees':
      return { kind: id, userIds: [...input.userIds] };
    case 'setStartDate':
      return { kind: 'setDates', desiredStartAt: input.desiredStartAt };
    case 'setDueDate':
      return { kind: 'setDates', desiredDueAt: input.desiredDueAt };
    case 'setBothDates':
      return {
        kind: 'setDates',
        desiredStartAt: input.desiredStartAt,
        desiredDueAt: input.desiredDueAt,
      };
    case 'setProject':
      return { kind: 'setProject', projectId: input.projectId };
    case 'setType':
      return { kind: 'setType', typeId: input.typeId };
    case 'setUrgent':
      return { kind: 'setUrgent', isUrgent: input.isUrgent };
  }
}
