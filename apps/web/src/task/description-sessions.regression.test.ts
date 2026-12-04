// Regression: one editing session of a description showed in Registro as many "mudou a descrição"
// entries, one per autosave, and writing a new task's description in several sittings still made
// one entry per sitting (owner, 2026-12-03: task 123, saved 7 times between other work). Saves by
// the same person in a row, on the same day, with no other entry between them, now show as one
// entry: from the text before the first save to the text after the last. The creator's own first
// writing goes into "criou a tarefa". The events themselves stay one per save.
import type { TaskLogEntryResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import { mergeDescriptionSessions } from './descriptionSessions.js';

const felipe = { id: 'felipe', name: 'Felipe' };
const ana = { id: 'ana', name: 'Ana' };

/** "14:58" on 3 Dec 2026, or "4 09:00" on the 4th, on this machine's clock (Registro's days). */
function localTime(dayAndTime: string): string {
  const [day, time] = dayAndTime.includes(' ') ? dayAndTime.split(' ') : ['3', dayAndTime];
  const [hours, minutes] = time!.split(':').map(Number);
  return new Date(2026, 11, Number(day), hours, minutes).toISOString();
}

function created(id: string, at: string, description = ''): TaskLogEntryResponse {
  return {
    id,
    at: localTime(at),
    actor: felipe,
    type: 'task.created',
    data: { appliedChainRule: false, after: { title: 'Tarefa 123', description } },
  };
}

function descriptionSave(
  id: string,
  at: string,
  before: string,
  after: string,
  actor = felipe,
): TaskLogEntryResponse {
  return {
    id,
    at: localTime(at),
    actor,
    type: 'task.updated',
    data: { before: { description: before }, after: { description: after } },
  };
}

function moved(id: string, at: string, actor = felipe): TaskLogEntryResponse {
  return {
    id,
    at: localTime(at),
    actor,
    type: 'task.moved',
    data: { fromStageId: 'a', toStageId: 'b' },
  };
}

test('saves of one editing session, newest first, show as one change from first to last', () => {
  const log = [
    descriptionSave('e3', '14:59', '<p>ab</p>', '<p>abc</p>'),
    descriptionSave('e2', '14:58', '<p>a</p>', '<p>ab</p>'),
    descriptionSave('e1', '14:58', '<p></p>', '<p>a</p>'),
    moved('m1', '08:42'),
  ];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['e1', 'm1']);
  expect(merged[0]!.at).toBe(localTime('14:59'));
  expect(merged[0]!.data).toEqual({
    before: { description: '<p></p>' },
    after: { description: '<p>abc</p>' },
  });
});

test('oldest first (the tree) merges the same way', () => {
  const log = [
    descriptionSave('e1', '14:58', '<p></p>', '<p>a</p>'),
    descriptionSave('e2', '14:59', '<p>a</p>', '<p>ab</p>'),
  ];

  const merged = mergeDescriptionSessions(log, 'oldest-first');

  expect(merged).toHaveLength(1);
  expect(merged[0]!.data).toEqual({
    before: { description: '<p></p>' },
    after: { description: '<p>ab</p>' },
  });
});

test('another person, or another entry between, starts a new session', () => {
  const log = [
    descriptionSave('e4', '15:30', 'c', 'd'),
    descriptionSave('e3', '14:59', 'b', 'c', ana),
    moved('m1', '14:58'),
    descriptionSave('e2', '14:57', 'a', 'b'),
    descriptionSave('e1', '14:00', '', 'a'),
  ];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['e4', 'e3', 'm1', 'e1']);
});

test('a long pause on the same day keeps one session; the next day starts a new one', () => {
  const log = [
    descriptionSave('e3', '4 09:00', 'c', 'd'),
    descriptionSave('e2', '17:00', 'b', 'c'),
    descriptionSave('e1', '09:00', 'a', 'b'),
  ];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['e3', 'e1']);
  expect(merged[1]!.data).toEqual({ before: { description: 'a' }, after: { description: 'c' } });
});

test('writing a new task in several sittings shows as "criou a tarefa" with the text written', () => {
  const log = [
    descriptionSave('s6', '17:40', '<p>v5</p>', '<p>v6</p>'),
    descriptionSave('s5', '16:05', '<p>v4</p>', '<p>v5</p>'),
    descriptionSave('s4', '15:20', '<p>v3</p>', '<p>v4</p>'),
    descriptionSave('s3', '13:10', '<p>v2</p>', '<p>v3</p>'),
    descriptionSave('s2', '11:45', '<p>v1</p>', '<p>v2</p>'),
    descriptionSave('s1', '10:02', '', '<p>v1</p>'),
    created('c1', '10:00'),
  ];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged).toHaveLength(1);
  expect(merged[0]!.id).toBe('c1');
  expect(merged[0]!.type).toBe('task.created');
  expect(merged[0]!.at).toBe(localTime('10:00'));
  expect(merged[0]!.data.descriptionWritten).toEqual({ before: '', after: '<p>v6</p>', saves: 6 });
});

test("the creator's writing folds the same way oldest first (the tree)", () => {
  const log = [
    created('c1', '10:00', '<p>início</p>'),
    descriptionSave('s1', '10:02', '<p>início</p>', '<p>v1</p>'),
    descriptionSave('s2', '11:45', '<p>v1</p>', '<p>v2</p>'),
  ];

  const merged = mergeDescriptionSessions(log, 'oldest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['c1']);
  expect(merged[0]!.data.descriptionWritten).toEqual({
    before: '<p>início</p>',
    after: '<p>v2</p>',
    saves: 2,
  });
});

test('once a colleague acts on the new task, later writing is its own entry', () => {
  const log = [
    descriptionSave('s3', '16:00', '<p>v2</p>', '<p>v3</p>'),
    descriptionSave('s2', '15:00', '<p>v1</p>', '<p>v2</p>'),
    moved('m1', '14:00', ana),
    descriptionSave('s1', '10:02', '', '<p>v1</p>'),
    created('c1', '10:00'),
  ];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['s2', 'm1', 'c1']);
  expect(merged[2]!.data.descriptionWritten).toEqual({ before: '', after: '<p>v1</p>', saves: 1 });
});

test("someone else's first edit of a new task is not folded into its creation", () => {
  const log = [descriptionSave('s1', '10:02', '', '<p>v1</p>', ana), created('c1', '10:00')];

  const merged = mergeDescriptionSessions(log, 'newest-first');

  expect(merged.map((entry) => entry.id)).toEqual(['s1', 'c1']);
  expect(merged[1]!.data.descriptionWritten).toBeUndefined();
});

test('a save that changed other fields too is not merged', () => {
  const log = [
    descriptionSave('e2', '14:59', 'a', 'b'),
    {
      ...descriptionSave('e1', '14:58', '', 'a'),
      data: { before: { description: '', title: 'x' }, after: { description: 'a', title: 'y' } },
    },
  ];

  expect(mergeDescriptionSessions(log, 'newest-first')).toHaveLength(2);
});

test('a chain’s tasks keep their own sessions', () => {
  const log = [
    { ...descriptionSave('e2', '14:59', 'a', 'b'), taskNumber: 2 },
    { ...descriptionSave('e1', '14:58', '', 'a'), taskNumber: 1 },
  ];

  expect(mergeDescriptionSessions(log, 'newest-first')).toHaveLength(2);
});
