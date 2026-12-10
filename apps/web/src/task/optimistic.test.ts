import type { TaskResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { withChanges } from './optimistic.js';

const task: TaskResponse = {
  id: 't1',
  number: 12,
  title: 'Antes',
  boardId: 'b1',
  stageId: 's1',
  position: 'a0',
  enteredStageAt: '2026-11-01T12:00:00.000Z',
  projectId: null,
  typeId: null,
  desiredStartAt: null,
  desiredDueAt: null,
  isUrgent: false,
  isClosed: false,
  createdBy: 'ana',
  createdAt: '2026-11-27T12:00:00.000Z',
  updatedAt: '2026-11-27T12:00:00.000Z',
  description: null,
  assignees: [{ id: 'ana', name: 'Ana', canUnassign: false }],
  createdFrom: null,
  chain: { main: null, followups: [], isEnabled: true },
  tags: [],
  commentCount: 0,
  estimateMinutes: null,
  isOngoing: false,
  boardName: 'Sprint 150',
  canOpenBoard: true,
  stageName: 'Backlog',
  canEdit: true,
  canDelete: true,
  isLocked: false,
};

const names = new Map([
  ['ana', 'Ana'],
  ['bia', 'Bia'],
]);

describe('withChanges', () => {
  it('shows the changed fields before the server answers', () => {
    const shown = withChanges(task, { title: 'Depois', isUrgent: true }, names);
    expect(shown).toMatchObject({ title: 'Depois', isUrgent: true, description: null });
  });

  it('shows the new assignee list in order, with their names', () => {
    const shown = withChanges(task, { assigneeIds: ['ana', 'bia'] }, names);
    expect(shown.assignees).toEqual([
      { id: 'ana', name: 'Ana', canUnassign: false },
      { id: 'bia', name: 'Bia', canUnassign: true },
    ]);
  });

  it('leaves out a person whose name it does not know yet (the answer brings it)', () => {
    const shown = withChanges(task, { assigneeIds: ['ana', 'zeca'] }, names);
    expect(shown.assignees).toEqual([{ id: 'ana', name: 'Ana', canUnassign: false }]);
  });
});
