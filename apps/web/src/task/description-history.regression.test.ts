// @vitest-environment happy-dom
// Historical comparisons use the event snapshots, including clearing a description.
import type { TaskLogEntryResponse } from '@rr/shared';
import { descriptionRevision } from './descriptionHistory.js';
import { descriptionChanges, descriptionText, focusedTextDiff } from './conflictDiff.js';

const entry = (data: TaskLogEntryResponse['data']): TaskLogEntryResponse => ({
  id: 'historical-edit',
  at: '2026-12-02T12:00:00.000Z',
  actor: null,
  type: 'task.updated',
  data,
});

test('uses this edit’s before and after, leaving unchanged sections out', () => {
  const before = '<p>Unchanged introduction</p><p>Use the old endpoint.</p><p>Unchanged footer</p>';
  const after = before.replace('old', 'new');
  const revision = descriptionRevision(
    entry({ before: { description: before }, after: { description: after } }),
  );
  expect(revision).toEqual({ before, after });
  const passages = descriptionChanges(revision!.before, revision!.after);
  expect(passages).toHaveLength(1);
  expect(JSON.stringify(passages)).not.toContain('Unchanged');
  const parts = focusedTextDiff(
    descriptionText(passages[0]!.before),
    descriptionText(passages[0]!.after),
  );
  expect(parts.filter((part) => part.kind === 'removed').map((part) => part.text)).toEqual(['old']);
  expect(parts.filter((part) => part.kind === 'added').map((part) => part.text)).toEqual(['new']);
});

test('handles added and cleared descriptions without treating a missing snapshot as empty', () => {
  expect(
    descriptionRevision(
      entry({ before: { description: null }, after: { description: '<p>Added</p>' } }),
    ),
  ).toEqual({ before: '', after: '<p>Added</p>' });
  expect(
    descriptionRevision(
      entry({ before: { description: '<p>Removed</p>' }, after: { description: null } }),
    ),
  ).toEqual({ before: '<p>Removed</p>', after: '' });
  expect(
    descriptionRevision(entry({ after: { description: 'Historical value without before' } })),
  ).toBeNull();
  expect(
    descriptionRevision(entry({ before: { title: 'Old' }, after: { title: 'New' } })),
  ).toBeNull();
  expect(
    descriptionRevision(entry({ before: { description: 'Same' }, after: { description: 'Same' } })),
  ).toBeNull();
});
