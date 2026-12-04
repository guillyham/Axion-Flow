// How a task link looks in the description (TaskLinkNode.ts). A task the reader sees shows as
// `#number Title` and opens in the app's own task tabs; Ctrl, Shift or middle click leave it to
// the browser (a new browser tab). A task the reader cannot see shows `#number` alone, or, for a
// link imported from Runrun.it, the plain link it was.
import { useNavigate } from '@tanstack/react-router';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import type { MouseEvent } from 'react';
import type { TaskLinkAttributes } from './TaskLinkNode.js';
import { useTaskLinkState } from './TaskLinkTitles.js';

/** A plain left click, which the app handles; any other click is the browser's. */
function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

export function TaskLinkView({ node }: ReactNodeViewProps) {
  const { number, runrunitHref, runrunitText } = node.attrs as TaskLinkAttributes;
  const state = useTaskLinkState(number);
  const navigate = useNavigate();

  if (state.kind === 'visible') {
    const openInTab = (event: MouseEvent) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      void navigate({ to: '/tasks/$number', params: { number: String(number) } });
    };
    return (
      <NodeViewWrapper as="span" className="task-link-node">
        <a
          className="task-link"
          href={`/tasks/${number}`}
          data-task-number={number}
          data-closed={state.task.isClosed || undefined}
          onClick={openInTab}
        >
          <span className="task-link__number">#{number}</span> {state.task.title}
        </a>
      </NodeViewWrapper>
    );
  }

  if (runrunitHref !== null) {
    return (
      <NodeViewWrapper as="span" className="task-link-node">
        <a href={runrunitHref} target="_blank" rel="noopener noreferrer nofollow">
          {runrunitText}
        </a>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper as="span" className="task-link-node">
      <span
        className="task-link task-link--unknown"
        data-task-number={number}
        aria-busy={state.kind === 'loading' || undefined}
      >
        #{number}
      </span>
    </NodeViewWrapper>
  );
}
