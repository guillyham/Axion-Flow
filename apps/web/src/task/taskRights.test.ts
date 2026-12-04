import { describe, expect, it } from 'vitest';
import { taskRights } from './taskRights.js';

const open = { canEdit: true, canOpenBoard: true, isLocked: false };

describe('taskRights', () => {
  it('lets someone who may edit an open task change everything', () => {
    expect(taskRights(open)).toEqual({
      canEdit: true,
      canEditContent: true,
      isLockedUntilReopened: false,
      canWorkOnBoard: true,
    });
  });

  it('locks a finished task’s content for everyone, but keeps it movable so it can be reopened', () => {
    expect(taskRights({ ...open, isLocked: true })).toEqual({
      canEdit: true,
      canEditContent: false,
      isLockedUntilReopened: true,
      canWorkOnBoard: true,
    });
  });

  it('locks everything for a follower without "pode editar", finished or not, with no reopen hint', () => {
    const follower = { canEdit: false, canOpenBoard: false };
    expect(taskRights({ ...follower, isLocked: false })).toEqual({
      canEdit: false,
      canEditContent: false,
      isLockedUntilReopened: false,
      canWorkOnBoard: false,
    });
    expect(taskRights({ ...follower, isLocked: true }).isLockedUntilReopened).toBe(false);
  });
});
