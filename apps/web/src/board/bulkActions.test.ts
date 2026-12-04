import { describe, expect, it } from 'vitest';
import { bulkActionBody, emptyBulkInput, isBulkInputReady } from './bulkActions.js';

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

  it('sets the project, or sets or clears the type', () => {
    expect(bulkActionBody('setProject', { ...emptyBulkInput, projectId: 'p1' })).toEqual({
      kind: 'setProject',
      projectId: 'p1',
    });
    expect(bulkActionBody('setType', emptyBulkInput)).toEqual({ kind: 'setType', typeId: null });
  });

  it('never takes the project away: every task belongs to one', () => {
    expect(() => bulkActionBody('setProject', emptyBulkInput)).toThrow();
  });

  it('marks or unmarks urgent', () => {
    expect(bulkActionBody('setUrgent', { ...emptyBulkInput, isUrgent: false })).toEqual({
      kind: 'setUrgent',
      isUrgent: false,
    });
  });
});

describe('isBulkInputReady', () => {
  it('moves once a board and a column are picked; the Backlog stands in for the column', () => {
    expect(isBulkInputReady('move', emptyBulkInput, null)).toBe(false);
    expect(isBulkInputReady('move', { ...emptyBulkInput, boardId: 'b1' }, null)).toBe(false);
    expect(isBulkInputReady('move', { ...emptyBulkInput, boardId: 'b1' }, 'backlog')).toBe(true);
    expect(
      isBulkInputReady('move', { ...emptyBulkInput, boardId: 'b1', stageId: 's1' }, null),
    ).toBe(true);
  });

  it('adds or removes people once someone is picked', () => {
    expect(isBulkInputReady('addAssignees', emptyBulkInput, null)).toBe(false);
    expect(isBulkInputReady('removeAssignees', { ...emptyBulkInput, userIds: ['u1'] }, null)).toBe(
      true,
    );
  });

  it('sets the project only once one is picked: there is no "Sem projeto"', () => {
    expect(isBulkInputReady('setProject', emptyBulkInput, null)).toBe(false);
    expect(isBulkInputReady('setProject', { ...emptyBulkInput, projectId: 'p1' }, null)).toBe(true);
  });

  it('needs nothing more for the other actions', () => {
    expect(isBulkInputReady('delete', emptyBulkInput, null)).toBe(true);
    expect(isBulkInputReady('setType', emptyBulkInput, null)).toBe(true);
  });
});
