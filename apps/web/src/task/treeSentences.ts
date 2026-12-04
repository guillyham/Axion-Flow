// What each commit of Registro's tree says. The chain's own steps get sentences of their own
// (delivered, reopened, moved to another board, a follow-up's first commit); everything else says
// what the list says (logSentences.ts), as seen from the commit's task.
import { logSentence, type LogContext, type LogSentence } from './logSentences.js';
import type { TreeCommit } from './treeCommits.js';

/** Names for the ids the chain's entries hold, across every board the chain went through. */
export type TreeContext = Omit<LogContext, 'taskNumber' | 'createdFromNumber' | 'mainNumber'> & {
  /** The trunk; null when the reader cannot see the main task. */
  mainNumber: number | null;
  titleOf(taskNumber: number): string;
  boardName(id: string): string;
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function treeSentence(commit: TreeCommit, context: TreeContext): LogSentence {
  const { data } = commit.entry;
  const isFollowupStart =
    commit.kind === 'created' &&
    commit.entry.type === 'task.created' &&
    commit.taskNumber !== context.mainNumber;
  if (isFollowupStart) {
    return { key: 'followupStarted', values: { title: context.titleOf(commit.taskNumber) } };
  }
  const from = context.stageName(text(data.fromStageId));
  const to = context.stageName(text(data.toStageId));
  switch (commit.kind) {
    case 'delivered':
      return { key: 'delivered', values: { stage: to } };
    case 'reopened':
      return { key: 'reopened', values: { from, to } };
    case 'boardMoved':
      return {
        key: 'boardMoved',
        values: {
          from: context.boardName(text(data.fromBoardId)),
          to: context.boardName(text(data.toBoardId)),
          stage: to,
        },
      };
    default:
      return logSentence(commit.entry, {
        ...context,
        taskNumber: commit.taskNumber,
        // Where a task was made from ("Criar a partir desta") is for the list of that task.
        createdFromNumber: null,
      });
  }
}
