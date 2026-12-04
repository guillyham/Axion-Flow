// Different fields merge; competing values and the estimate/ongoing pair keep a choice.
import type { TaskResponse } from '@rr/shared';
import { ApiError } from '../api.js';
import {
  editValues,
  conflictingEditFields,
  saveTaskEdit,
  rememberOwnEdit,
  independentChanges,
} from './taskEditMerge.js';

const original = {
  number: 42,
  version: 'a'.repeat(64),
  title: 'Original',
  description: '<p>Original</p>',
  isUrgent: false,
  estimateMinutes: 120,
  isOngoing: false,
  assignees: [],
} as unknown as TaskResponse;

test('merges a stale title edit with another person’s urgency and retries with the saved revision', async () => {
  const current = { ...editValues(original), isUrgent: true, version: 'b'.repeat(64) };
  const write = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(409, 'conflict', 'Changed', { current }))
    .mockResolvedValueOnce({ ...original, title: 'Mine', isUrgent: true, version: 'c'.repeat(64) });
  const saved = await saveTaskEdit(
    42,
    { title: 'Mine', expectedVersion: original.version },
    editValues(original),
    write,
  );
  expect(saved.isUrgent).toBe(true);
  expect(write).toHaveBeenLastCalledWith(42, { title: 'Mine', expectedVersion: current.version });
});

test('does not retry a conflicting field or a change whose original values are unavailable', async () => {
  const current = { ...editValues(original), title: 'Someone else', version: 'b'.repeat(64) };
  const error = new ApiError(409, 'conflict', 'Changed', { current });
  const write = vi.fn().mockRejectedValue(error);
  await expect(saveTaskEdit(42, { title: 'Mine' }, editValues(original), write)).rejects.toBe(
    error,
  );
  await expect(saveTaskEdit(42, { title: 'Mine' }, undefined, write)).rejects.toBe(error);
  expect(write).toHaveBeenCalledTimes(2);
});

test('checks again if a second writer races the merge attempt', async () => {
  const first = { ...editValues(original), isUrgent: true, version: 'b'.repeat(64) };
  const second = { ...first, title: 'Racing title', version: 'c'.repeat(64) };
  const error = new ApiError(409, 'conflict', 'Changed', { current: second });
  const write = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(409, 'conflict', 'Changed', { current: first }))
    .mockRejectedValueOnce(error);
  await expect(saveTaskEdit(42, { title: 'Mine' }, editValues(original), write)).rejects.toBe(
    error,
  );
  expect(write).toHaveBeenCalledTimes(2);
});

test('treats an identical value as safe, and estimate and ongoing as a coupled edit', () => {
  const base = editValues(original);
  expect(conflictingEditFields(base, { ...base, title: 'Mine' }, { title: 'Mine' })).toEqual([]);
  expect(
    conflictingEditFields(
      base,
      { ...base, estimateMinutes: null, isOngoing: true },
      { estimateMinutes: 60 },
    ),
  ).toEqual(['estimateMinutes', 'isOngoing']);
  expect(
    conflictingEditFields(base, { ...base, title: 'Saved' }, { title: 'Mine', isUrgent: true }),
  ).toEqual(['title']);
});

test('own saves advance only their fields, preserving conflicts in other queued edits', () => {
  const bases = new Map([[original.version!, editValues(original)]]);
  rememberOwnEdit(
    bases,
    { ...original, title: 'Mine', isUrgent: true, version: 'b'.repeat(64) },
    { title: 'Mine' },
  );
  const base = bases.get(original.version!)!;
  expect(base.title).toBe('Mine');
  expect(base.isUrgent).toBe(false);
  expect(conflictingEditFields(base, { ...base, isUrgent: true }, { isUrgent: false })).toEqual([
    'isUrgent',
  ]);
});

test('an assignee list compares membership rather than order and a coupled field cannot merge alone', () => {
  const base = { ...editValues(original), assigneeIds: ['A', 'B'] };
  expect(
    conflictingEditFields(base, { ...base, assigneeIds: ['b', 'a'] }, { assigneeIds: [] }),
  ).toEqual([]);
  expect(
    conflictingEditFields(base, { ...base, estimateMinutes: 180 }, { estimateMinutes: 60 }),
  ).toEqual(['estimateMinutes', 'isOngoing']);
});

test('choosing the saved conflicting value preserves unrelated changes in the same patch', () => {
  const base = editValues(original);
  expect(
    independentChanges(
      base,
      { ...base, title: 'Saved' },
      { title: 'Mine', isUrgent: true, expectedVersion: original.version },
    ),
  ).toEqual({ isUrgent: true });
  expect(
    independentChanges(
      base,
      { ...base, estimateMinutes: 180 },
      { estimateMinutes: 60, isOngoing: false, title: 'Mine' },
    ),
  ).toEqual({ title: 'Mine' });
});

test('a description retry keeps its editor ownership and never treats it as a content field', async () => {
  const current = { ...editValues(original), isUrgent: true, version: 'b'.repeat(64) };
  const editLeaseId = '11111111-1111-4111-8111-111111111111';
  const changes = { description: '<p>Mine</p>', editLeaseId, expectedVersion: original.version };
  const write = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(409, 'conflict', 'Changed', { current }))
    .mockResolvedValueOnce({ ...original, description: changes.description, isUrgent: true });
  await saveTaskEdit(42, changes, editValues(original), write);
  expect(write).toHaveBeenLastCalledWith(42, { ...changes, expectedVersion: current.version });
  expect(
    independentChanges(
      editValues(original),
      { ...current, title: 'Someone else' },
      { ...changes, title: 'My title' },
    ),
  ).toEqual({ description: changes.description, editLeaseId });
});
