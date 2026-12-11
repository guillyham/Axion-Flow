// The bulk actions of the selection bar and the column menu (spec §27), each one entry here: its
// label, and how what the person picked becomes the `action` of `POST /tasks/bulk`. The three
// "Datas" entries are one API action (`setDates`) that differ in which dates they set.
//
// `setType` (the grid icon) and `setUrgent` (the square icon) are still to confirm with the user
// (§27). Each is one entry here and one button in SelectionBar, so changing or dropping one
// touches only those lines.
import type { BulkTaskAction, PermissionKey } from '@rr/shared';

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

const TO_EDIT: readonly PermissionKey[] = ['tasks.edit'];
const TO_ASSIGN: readonly PermissionKey[] = ['tasks.edit', 'tasks.assign'];

/** The permissions of the actions that need other than Editar tarefas alone. */
const NEEDS: Partial<Record<BulkActionId, readonly PermissionKey[]>> = {
  addAssignees: TO_ASSIGN,
  removeAssignees: TO_ASSIGN,
  clearAssignees: TO_ASSIGN,
  delete: ['tasks.delete'],
};

/**
 * Whether to offer the action: every one changes tasks, so it needs Editar tarefas, but deleting
 * them, which is Excluir tarefas alone; those about people need Atribuir tarefas too. `may` says whether the person has one at any reach; on which of the tasks it
 * reaches, the server decides one by one and the dialog's answer says (apps/api commands/bulk.ts).
 */
export function isBulkActionOffered(
  action: BulkActionId,
  may: (permission: PermissionKey) => boolean,
): boolean {
  return (NEEDS[action] ?? TO_EDIT).every(may);
}

/** Which date fields each "Datas" action shows. */
export const DATE_FIELDS: Partial<Record<BulkActionId, { start: boolean; due: boolean }>> = {
  setStartDate: { start: true, due: false },
  setDueDate: { start: false, due: true },
  setBothDates: { start: true, due: true },
};

/**
 * What the action's dialog asks for. `null` dates and type mean "none" (clears it); `null` project
 * means none picked yet, since a task is never taken out of its project (docs/features.md
 * "Projeto obrigatório").
 */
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

/** Whether the action has what it needs to be sent; `backlogId` is the target board's Backlog. */
export function isBulkInputReady(
  action: BulkActionId,
  input: BulkInput,
  backlogId: string | null,
): boolean {
  if (action === 'move')
    return input.boardId !== '' && (input.stageId !== '' || backlogId !== null);
  if (action === 'addAssignees' || action === 'removeAssignees') return input.userIds.length > 0;
  if (action === 'setProject') return input.projectId !== null;
  return true;
}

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
      if (input.projectId === null) throw new Error('Pick the project to move the tasks to');
      return { kind: 'setProject', projectId: input.projectId };
    case 'setType':
      return { kind: 'setType', typeId: input.typeId };
    case 'setUrgent':
      return { kind: 'setUrgent', isUrgent: input.isUrgent };
  }
}
