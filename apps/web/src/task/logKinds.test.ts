import type { TaskLogEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { LOG_FILTERS, logKind, matchesFilter } from './logKinds.js';

const entry = (type: string, data: Record<string, unknown> = {}): TaskLogEntryResponse => ({
  id: type,
  at: '2026-11-28T10:00:00.000Z',
  actor: null,
  type,
  data,
});

describe('logKind', () => {
  it('puts creating and moving the task under Etapas', () => {
    expect(logKind(entry('task.moved'))).toEqual({ filter: 'stages', mark: '→', tone: 'plain' });
    expect(logKind(entry('task.created'))).toEqual({ filter: 'stages', mark: '✦', tone: 'plain' });
    expect(logKind(entry('followup.created')).filter).toBe('stages');
    expect(logKind(entry('task.cloned')).filter).toBe('stages');
    expect(logKind(entry('task.chain_round_started'))).toEqual({
      filter: 'stages',
      mark: '↻',
      tone: 'plain',
    });
  });

  it('puts a copied comment under Comentários and files under Anexos, in blue', () => {
    expect(logKind(entry('comment.copied'))).toEqual({
      filter: 'comments',
      mark: '↗',
      tone: 'info',
    });
    expect(logKind(entry('attachment.created'))).toEqual({
      filter: 'files',
      mark: '+',
      tone: 'info',
    });
    expect(logKind(entry('attachment.deleted')).filter).toBe('files');
    expect(logKind(entry('task.link_cut'))).toEqual({ filter: 'stages', mark: '✂', tone: 'plain' });
  });

  it('puts edits and assignees under Campos, with the flag in red for urgency', () => {
    expect(logKind(entry('task.updated', { after: { isUrgent: true } }))).toEqual({
      filter: 'fields',
      mark: '⚑',
      tone: 'danger',
    });
    expect(logKind(entry('task.updated', { after: { title: 'Novo' } }))).toEqual({
      filter: 'fields',
      mark: '✎',
      tone: 'plain',
    });
    expect(logKind(entry('task.assigned'))).toEqual({ filter: 'fields', mark: '@', tone: 'plain' });
    expect(logKind(entry('task.unassigned')).filter).toBe('fields');
  });
});

describe('matchesFilter', () => {
  it('shows everything under Tudo and only its own kind under a chip', () => {
    const moved = entry('task.moved');
    expect(matchesFilter(moved, 'all')).toBe(true);
    expect(matchesFilter(moved, 'stages')).toBe(true);
    expect(matchesFilter(moved, 'files')).toBe(false);
  });

  it('offers the prototype chips, Tempo included', () => {
    expect(LOG_FILTERS).toEqual(['all', 'stages', 'time', 'comments', 'files', 'fields']);
  });
});

describe('time entries', () => {
  it('puts play under Tempo with the green play mark, and pause beside it', () => {
    expect(logKind(entry('time_entry.started'))).toEqual({
      filter: 'time',
      mark: '▶',
      tone: 'live',
    });
    expect(logKind(entry('time_entry.stopped'))).toEqual({
      filter: 'time',
      mark: '‖',
      tone: 'plain',
    });
  });

  it('puts an adjustment under Tempo, red when time was taken off', () => {
    const added = entry('time_entry.added', { after: { durationSeconds: 1800 } });
    const removed = entry('time_entry.added', { after: { durationSeconds: -900 } });
    const deleted = entry('time_entry.deleted', { before: { durationSeconds: 1800 } });
    expect(logKind(added)).toEqual({ filter: 'time', mark: '±', tone: 'plain' });
    expect(logKind(removed)).toEqual({ filter: 'time', mark: '±', tone: 'danger' });
    expect(logKind(deleted).tone).toBe('danger');
  });
});
