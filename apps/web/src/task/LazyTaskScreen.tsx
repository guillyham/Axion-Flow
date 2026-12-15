// The task screen as the task tab, the task window and the mini windows draw it: loaded the first
// time a task is opened (components/lazyPart.ts). The task screen brings the text editor and every
// part of a task, about a third of the app, which a board or a list does not need until a task
// opens. The task's data is asked for at once, alongside the code, rather than after it.
import { useQuery } from '@tanstack/react-query';
import { Suspense, type ComponentProps } from 'react';
import { lazyPart } from '../components/lazyPart.js';
import { taskQuery } from '../queries.js';
import type { TaskScreen } from './TaskScreen.js';
import { TaskScreenPlaceholder } from './TaskScreenPlaceholder.js';

const TaskScreenPart = lazyPart(() => import('./TaskScreen.js'), 'TaskScreen');

export function LazyTaskScreen(props: ComponentProps<typeof TaskScreen>) {
  useQuery(taskQuery(props.number));
  return (
    <Suspense fallback={<TaskScreenPlaceholder />}>
      <TaskScreenPart {...props} />
    </Suspense>
  );
}
