import { describe, expect, it } from 'vitest';
import { keys } from '../queries.js';
import { createOwnWrites, OWN_WRITE_ECHO_MS } from './ownWrites.js';
import type { LiveEvent } from './socket.js';

const ME = 'user-ana';
const SAVED_AT = Date.parse('2026-12-03T12:00:00.000Z');
const applied = [{ queryKey: keys.task(7), exact: true }];

function echo(overrides: Partial<LiveEvent> = {}): LiveEvent {
  return {
    id: 'e1',
    type: 'task.updated',
    entityType: 'task',
    entityId: 't7',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: ME },
    subject: { taskNumber: 7, boardIds: ['b1'] },
    ...overrides,
  };
}

describe('own writes', () => {
  it('the echo of a write this tab made names what the write already put in the cache', () => {
    const ownWrites = createOwnWrites();
    ownWrites.remember(7, applied, SAVED_AT);

    expect(ownWrites.appliedFor(echo(), ME, SAVED_AT + 300)).toEqual(applied);
  });

  it('someone else’s change to the same task skips nothing', () => {
    const ownWrites = createOwnWrites();
    ownWrites.remember(7, applied, SAVED_AT);

    const theirs = echo({ actor: { kind: 'user', id: 'user-bruno' } });
    expect(ownWrites.appliedFor(theirs, ME, SAVED_AT + 300)).toEqual([]);
  });

  it('the person’s change to another task skips nothing', () => {
    const ownWrites = createOwnWrites();
    ownWrites.remember(7, applied, SAVED_AT);

    const other = echo({ subject: { taskNumber: 8, boardIds: ['b1'] } });
    expect(ownWrites.appliedFor(other, ME, SAVED_AT + 300)).toEqual([]);
  });

  it('a later change by the same person (another tab, a moment after) skips nothing', () => {
    const ownWrites = createOwnWrites();
    ownWrites.remember(7, applied, SAVED_AT);

    expect(ownWrites.appliedFor(echo(), ME, SAVED_AT + OWN_WRITE_ECHO_MS + 1)).toEqual([]);
  });

  it('the echo of a saved thing that is not a task names what its save already reloaded', () => {
    const ownWrites = createOwnWrites();
    const reloaded = [{ queryKey: ['reports', 'custom'], exact: true }];
    ownWrites.rememberEntitySaved('report-1', reloaded, SAVED_AT);

    const saved = echo({ type: 'custom_report.updated', entityType: 'custom_report' });
    expect(
      ownWrites.appliedFor({ ...saved, entityId: 'report-1', subject: {} }, ME, SAVED_AT + 300),
    ).toEqual(reloaded);
    expect(
      ownWrites.appliedFor({ ...saved, entityId: 'report-2', subject: {} }, ME, SAVED_AT + 300),
    ).toEqual([]);
  });

  it('before anyone is known to be signed in, skips nothing', () => {
    const ownWrites = createOwnWrites();
    ownWrites.remember(7, applied, SAVED_AT);

    expect(ownWrites.appliedFor(echo(), null, SAVED_AT + 300)).toEqual([]);
  });
});
