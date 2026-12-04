// The titles of the tasks a description links to, as the reader may see them: one request for the
// whole description (GET /task-links?numbers=…), shared with every link through a context. A task
// left out of the answer is hidden from the reader or deleted, and its link shows `#number` alone.
import type { TaskLinkResponse } from '@rr/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEditorState, type Editor } from '@tiptap/react';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { TaskLink } from './TaskLinkNode.js';

/** What a link knows of its task: still asking, a task the reader sees, or none to show. */
export type TaskLinkState =
  { kind: 'loading' } | { kind: 'visible'; task: TaskLinkResponse } | { kind: 'hidden' };

/** The answer, with the numbers it was asked for: a number asked later is still loading. */
type Answer = { askedFor: number[]; visible: Map<number, TaskLinkResponse> };

const TaskLinkAnswer = createContext<Answer | undefined>(undefined);

/** The numbers of every task link in the editor, sorted, as "12,34" (stable for the query key). */
function linkedNumbers(editor: Editor): string {
  const numbers = new Set<number>();
  editor.state.doc.descendants((node) => {
    if (node.type.name === TaskLink.name) numbers.add(node.attrs.number as number);
  });
  return [...numbers].sort((a, b) => a - b).join(',');
}

export function TaskLinkTitles({ editor, children }: { editor: Editor; children: ReactNode }) {
  const numbersKey = useEditorState({
    editor,
    selector: ({ editor: current }) => linkedNumbers(current),
  });
  const answer = useQuery({
    queryKey: keys.taskLinks(numbersKey),
    queryFn: async (): Promise<Answer> => {
      const askedFor = numbersKey.split(',').map(Number);
      const { items } = await api.visibleTaskLinks(askedFor);
      return { askedFor, visible: new Map(items.map((task) => [task.number, task])) };
    },
    enabled: numbersKey !== '',
    // While a newly added link is asked about, the others keep their titles.
    placeholderData: keepPreviousData,
  });
  return <TaskLinkAnswer.Provider value={answer.data}>{children}</TaskLinkAnswer.Provider>;
}

export function useTaskLinkState(number: number): TaskLinkState {
  const answer = useContext(TaskLinkAnswer);
  if (!answer || !answer.askedFor.includes(number)) return { kind: 'loading' };
  const task = answer.visible.get(number);
  return task ? { kind: 'visible', task } : { kind: 'hidden' };
}
