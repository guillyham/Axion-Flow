// Tarefa: one task in its own tab (§20 "Tasks open in tabs"). Opening it adds its tab to the
// strip; the page shows the task screen (the same one as the task window, §25), kept live by the
// app's live connection (live/LiveConnection.tsx). A task
// the person cannot see (or that no longer exists) shows the not-found screen, naming its number,
// and its tab goes away.
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';
import { ApiError, type Me } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { closeTaskTab, openTaskTab, usePreferences } from '../preferences.js';
import { keys, meQuery, taskQuery } from '../queries.js';
import { waitingTabs } from '../task/sharedTabs.js';
import { TaskScreen } from '../task/TaskScreen.js';
import { NotFoundScreen } from './not-found.js';
import { useMiniWindows } from '../task-windows/miniWindowsContext.js';

/** The task number in the URL, or `null` when it is not a positive whole number. */
export function parseTaskNumber(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function TaskPage() {
  const { number: raw } = useParams({ from: '/authed/tasks/$number' });
  const number = parseTaskNumber(raw);
  const { data: me } = useSuspenseQuery(meQuery);
  const queryClient = useQueryClient();
  const { preferences, update } = usePreferences();
  const task = useQuery({ ...taskQuery(number ?? 0), enabled: number !== null });
  const notFound = number === null || (task.error instanceof ApiError && task.error.status === 404);
  const miniWindows = useMiniWindows();
  const navigate = useNavigate();

  // Read the cache, not the render, so a tab closed a moment ago is not counted.
  const currentTabs = () =>
    queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? preferences.taskTabs;

  useEffect(() => {
    if (number === null) return;
    const tabs = currentTabs();
    const next = openTaskTab(
      tabs,
      number,
      number,
      waitingTabs(queryClient.getQueryData<Me>(keys.me)),
    );
    if (next !== tabs) update({ taskTabs: next });
    // Only when the task in the URL changes; the tabs are read from the cache above.
  }, [number]);

  useEffect(() => {
    if (!notFound || number === null) return;
    const tabs = currentTabs();
    if (tabs.includes(number)) update({ taskTabs: closeTaskTab(tabs, number) });
  }, [notFound, number]);

  // "Mover para mini janela": the task leaves its tab for a mini window over the last board.
  const moveToMiniWindow = (taskNumber: number) => {
    miniWindows.openMiniWindow(taskNumber);
    update({ taskTabs: closeTaskTab(currentTabs(), taskNumber) });
    if (preferences.boardId) {
      void navigate({ to: '/boards/$boardId', params: { boardId: preferences.boardId } });
      return;
    }
    void navigate({ to: '/boards' });
  };

  // The same screen for a number that does not exist and a task the person cannot see: the API
  // answers 404 for both, and nothing here may tell them apart.
  if (notFound) return <NotFoundScreen subject={{ kind: 'task', number }} />;

  return (
    <AppShell me={me}>
      <main className="page task-page">
        <TaskScreen
          number={number}
          onMoveToMini={miniWindows.isAvailable ? () => moveToMiniWindow(number) : undefined}
        />
      </main>
    </AppShell>
  );
}
