// Which of the chain history's entries Registro's tree draws, and as what kind of commit. The
// chain itself (created, stage moves, deliveries, reopenings, board moves, assignee changes) is
// always drawn; comments, files and field changes follow the chip filter, as in the list.
import type { HistoryEntryResponse, HistoryStageResponse } from '@rr/shared';
import { matchesFilter, type LogFilter } from './logKinds.js';

/**
 * delivered: into a `done` stage that is not aborted, from one that is not `done` (the move that
 * offers the next follow-up, spec §22); reopened: out of a `done` stage; boardMoved: to another
 * board; detail: comments, files and field changes.
 */
export type TreeCommitKind =
  'created' | 'delivered' | 'reopened' | 'boardMoved' | 'moved' | 'assignee' | 'detail';

export type TreeCommit = {
  key: string;
  taskNumber: number;
  kind: TreeCommitKind;
  entry: HistoryEntryResponse;
};

type StageOf = (id: string) => HistoryStageResponse | undefined;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function moveKind(entry: HistoryEntryResponse, stageOf: StageOf): TreeCommitKind {
  const from = stageOf(text(entry.data.fromStageId));
  const to = stageOf(text(entry.data.toStageId));
  const wasDone = from?.timeBehaviour === 'done';
  const isDone = to?.timeBehaviour === 'done';
  if (isDone && !wasDone && !to.isAborted) return 'delivered';
  if (wasDone && !isDone) return 'reopened';
  if (entry.data.fromBoardId !== entry.data.toBoardId) return 'boardMoved';
  return 'moved';
}

/** The commit an entry is drawn as; null for one the tree leaves out. */
export function treeCommitKind(
  entry: HistoryEntryResponse,
  stageOf: StageOf,
): TreeCommitKind | null {
  switch (entry.type) {
    case 'task.created':
    case 'task.cloned':
      return 'created';
    case 'followup.created':
      // Written with the follow-up's `task.created`: its first commit already says it.
      return null;
    case 'task.chain_round_started':
      // Written with the delivery that started it, whose new branch or stub already shows it.
      return null;
    case 'task.moved':
      return moveKind(entry, stageOf);
    case 'task.reopened':
      // Written with the move out of the done stage, whose "reabriu" commit already shows it;
      // the reason is in the list view.
      return null;
    case 'task.assigned':
    case 'task.unassigned':
      return 'assignee';
    default:
      return 'detail';
  }
}

/** The entries the tree draws under `filter`, oldest first like the entries. */
export function treeCommits(
  entries: readonly HistoryEntryResponse[],
  stageOf: StageOf,
  filter: LogFilter,
): TreeCommit[] {
  const commits: TreeCommit[] = [];
  for (const entry of entries) {
    const kind = treeCommitKind(entry, stageOf);
    if (kind === null) continue;
    if (kind === 'detail' && !matchesFilter(entry, filter)) continue;
    // A comment copy is one event shown on both of its tasks, so the id alone is not unique.
    commits.push({
      key: `${entry.taskNumber}:${entry.id}`,
      taskNumber: entry.taskNumber,
      kind,
      entry,
    });
  }
  return commits;
}
