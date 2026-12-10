// The note sent with a share is for its receivers only (Compartilhar): the `task.shared` event
// keeps it for the worker's bell entry, but a live message on `board:<id>` / `task:<n>` must not
// carry it to everyone who sees the task. Final review, 2026-12-09.
import type { StoredEvent } from '@rr/shared';
import { expect, test } from 'vitest';
import { toLiveEvent } from './relay.js';

const shared = {
  id: '01JEVENT00000000000000SHARE',
  seq: 1,
  companyId: '01JCOMPANY0000000000000000',
  type: 'task.shared',
  entityType: 'task',
  entityId: '01JTASK000000000000000TASK',
  actorType: 'user',
  actorId: '01JUSER000000000000000ANA0',
  payload: {
    after: {
      shares: [{ shareId: '01JSHARE0000000000000SHAR1', userId: '01JUSER0000000000000MARCIO' }],
      note: 'Só para o Márcio',
    },
  },
  occurredAt: new Date('2026-12-09T12:00:00.000Z'),
} as unknown as StoredEvent;

test('a live task.shared message names the receivers but not the note', () => {
  const message = toLiveEvent(shared);

  expect(JSON.stringify(message)).not.toContain('Só para o Márcio');
  expect(message.payload).toEqual({
    after: {
      shares: [{ shareId: '01JSHARE0000000000000SHAR1', userId: '01JUSER0000000000000MARCIO' }],
    },
  });
});
