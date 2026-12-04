import { describe, expect, it } from 'vitest';
import { bulkActionBody, emptyBulkInput } from './bulkActions.js';

describe('bulkActionBody', () => {
  it('sends the actions that need nothing more as they are', () => {
    expect(bulkActionBody('deliver', emptyBulkInput)).toEqual({ kind: 'deliver' });
    expect(bulkActionBody('clearAssignees', emptyBulkInput)).toEqual({ kind: 'clearAssignees' });
    expect(bulkActionBody('delete', emptyBulkInput)).toEqual({ kind: 'delete' });
  });

  it('moves to the picked board and stage', () => {
    const input = { ...emptyBulkInput, boardId: 'b1', stageId: 's2' };
    expect(bulkActionBody('move', input)).toEqual({ kind: 'move', boardId: 'b1', stageId: 's2' });
  });

  it('adds or removes the picked people', () => {
    const input = { ...emptyBulkInput, userIds: ['u1', 'u2'] };
    expect(bulkActionBody('addAssignees', input)).toEqual({
      kind: 'addAssignees',
      userIds: ['u1', 'u2'],
    });
    expect(bulkActionBody('removeAssignees', input)).toEqual({
      kind: 'removeAssignees',
      userIds: ['u1', 'u2'],
    });
  });

  it('sets only the dates the action is about; an empty field clears that date', () => {
    const input = { ...emptyBulkInput, desiredStartAt: '2026-12-01T15:00:00.000Z' };
    expect(bulkActionBody('setStartDate', input)).toEqual({
      kind: 'setDates',
      desiredStartAt: '2026-12-01T15:00:00.000Z',
    });
    expect(bulkActionBody('setDueDate', input)).toEqual({ kind: 'setDates', desiredDueAt: null });
    expect(bulkActionBody('setBothDates', input)).toEqual({
      kind: 'setDates',
      desiredStartAt: '2026-12-01T15:00:00.000Z',
      desiredDueAt: null,
    });
  });

  it('sets or clears the project and the type', () => {
    expect(bulkActionBody('setProject', { ...emptyBulkInput, projectId: 'p1' })).toEqual({
      kind: 'setProject',
      projectId: 'p1',
    });
    expect(bulkActionBody('setType', emptyBulkInput)).toEqual({ kind: 'setType', typeId: null });
  });

  it('marks or unmarks urgent', () => {
    expect(bulkActionBody('setUrgent', { ...emptyBulkInput, isUrgent: false })).toEqual({
      kind: 'setUrgent',
      isUrgent: false,
    });
  });
});
