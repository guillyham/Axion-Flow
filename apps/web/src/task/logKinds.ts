// What kind of thing each Registro entry is (task.dc.html): the filter chip it falls under, the
// mark in its round icon and the icon's colour. Entries come from the API's log, the time ones
// (play, pause, Ajustar tempo: `time_entry.*`) included.
import type { TaskLogEntryResponse } from '@rr/shared';

export const LOG_FILTERS = ['all', 'stages', 'time', 'comments', 'files', 'fields'] as const;
export type LogFilter = (typeof LOG_FILTERS)[number];

/**
 * plain: the neutral circle; info: blue (comments, files); danger: red (urgency, time taken off);
 * live: green (play).
 */
export type LogTone = 'plain' | 'info' | 'danger' | 'live';
export type LogKind = { filter: Exclude<LogFilter, 'all'>; mark: string; tone: LogTone };

function isUrgencyChange(entry: TaskLogEntryResponse): boolean {
  const after = (entry.data.after ?? {}) as Record<string, unknown>;
  return 'isUrgent' in after;
}

export function logKind(entry: TaskLogEntryResponse): LogKind {
  switch (entry.type) {
    case 'task.moved':
      return { filter: 'stages', mark: '→', tone: 'plain' };
    case 'task.reopened':
      return { filter: 'stages', mark: '↺', tone: 'plain' };
    case 'task.column_rules_bypassed':
      return { filter: 'stages', mark: '!', tone: 'danger' };
    case 'task.created':
    case 'task.cloned':
    case 'followup.created':
    case 'task.chain_linked':
    // A board rule created a task from this one, on another board (or could not).
    case 'board_automation.ran':
      return { filter: 'stages', mark: '✦', tone: 'plain' };
    case 'task.deleted':
      return { filter: 'stages', mark: '×', tone: 'danger' };
    case 'task.chain_round_started':
      return { filter: 'stages', mark: '↻', tone: 'plain' };
    case 'task.link_cut':
      return { filter: 'stages', mark: '✂', tone: 'plain' };
    case 'comment.copied':
      return { filter: 'comments', mark: '↗', tone: 'info' };
    case 'attachment.created':
      return { filter: 'files', mark: '+', tone: 'info' };
    case 'attachment.deleted':
      return { filter: 'files', mark: '−', tone: 'info' };
    case 'task.assigned':
    case 'task.unassigned':
    case 'task.follower_added':
    case 'task.shared':
    case 'task.follower_removed':
    case 'task.follower_edit_granted':
    case 'task.follower_edit_revoked':
      return { filter: 'fields', mark: '@', tone: 'plain' };
    case 'time_entry.started':
      return { filter: 'time', mark: '▶', tone: 'live' };
    case 'time_entry.stopped':
      return { filter: 'time', mark: '‖', tone: 'plain' };
    case 'time_entry.added':
    case 'time_entry.updated':
    case 'time_entry.deleted':
      return { filter: 'time', mark: '±', tone: takesTimeOff(entry) ? 'danger' : 'plain' };
    case 'task.updated':
      return isUrgencyChange(entry)
        ? { filter: 'fields', mark: '⚑', tone: 'danger' }
        : { filter: 'fields', mark: '✎', tone: 'plain' };
    default:
      // Anything newer: a change to the task's fields.
      return { filter: 'fields', mark: '✎', tone: 'plain' };
  }
}

/** An adjustment that took time off: a negative one added, or a positive one deleted. */
function takesTimeOff(entry: TaskLogEntryResponse): boolean {
  if (entry.type === 'time_entry.deleted') {
    const before = (entry.data.before ?? {}) as { durationSeconds?: number };
    return (before.durationSeconds ?? 0) > 0;
  }
  const after = (entry.data.after ?? {}) as { durationSeconds?: number };
  return (after.durationSeconds ?? 0) < 0;
}

export function kindMatches(kind: LogKind, filter: LogFilter): boolean {
  return filter === 'all' || kind.filter === filter;
}

export function matchesFilter(entry: TaskLogEntryResponse, filter: LogFilter): boolean {
  return kindMatches(logKind(entry), filter);
}
