// Tarefas recentes (owner request 2026-12-11): the clock in the top bar, beside the bell. It opens a
// panel, in the bell's look, with the last tasks the person opened, newest first, each once, and
// "Limpar tudo". The list is the person's own and is read from the server only when the panel
// opens, fresh each time, so the titles are today's and a task they no longer see is gone. Opening
// an entry is a navigation to the task, so "Abrir tarefas em" and "never open a task twice"
// (task/TaskNavigationGuard.tsx) apply as for every other task link. Openings are recorded by the
// task screen (useRecordTaskOpened.ts).
import type { RecentTaskResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { History } from '../components/icons.js';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { typeColourStyle } from '../components/TaskCardParts.js';
import { useDismiss } from '../components/useDismiss.js';
import { useScreenPlacement } from '../components/useScreenPlacement.js';
import { keys } from '../queries.js';
import { useWhenText } from '../task/useWhenText.js';

/** How many entries show before the list scrolls (owner, 2026-12-11: "5 task for height"). */
const ENTRIES_SHOWN = 5;

export function RecentTasksButton() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);
  // Under the clock and inside the window, as the bell's panel.
  const panel = useScreenPlacement(open, button);
  const label = t('recentTasks.title');

  return (
    <div className="recent-tasks" ref={root}>
      <button
        ref={button}
        type="button"
        className="icon-button recent-tasks__button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        <History />
      </button>
      {open && (
        <div
          className="bell__panel recent-tasks__panel"
          role="dialog"
          aria-label={label}
          ref={panel.list}
          style={panel.placement}
        >
          <RecentTasksPanel
            onChoose={() => setOpen(false)}
            onCleared={() => button.current?.focus()}
          />
        </div>
      )}
    </div>
  );
}

/** The panel's content, mounted only while it is open: that is when the list is asked for. */
function RecentTasksPanel({
  onChoose,
  onCleared,
}: {
  onChoose: () => void;
  /** After Limpar tudo, whose button is then off: focus goes back to the clock. */
  onCleared: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Forgotten as soon as the panel closes (gcTime 0): the next opening asks again, so nothing old
  // shows, not even for a moment.
  const recent = useQuery({
    queryKey: keys.recentTasks,
    queryFn: api.recentTasks,
    gcTime: 0,
    staleTime: 0,
  });
  const clear = useMutation({
    mutationFn: api.clearRecentTasks,
    onSuccess: () => {
      queryClient.setQueryData<RecentTaskResponse[]>(keys.recentTasks, []);
      onCleared();
    },
  });
  const items = recent.data ?? [];

  return (
    <>
      <div className="bell__header">
        <span className="bell__title">{t('recentTasks.title')}</span>
        <button
          type="button"
          className="bell__read-all recent-tasks__clear"
          onClick={() => clear.mutate()}
          disabled={items.length === 0 || clear.isPending}
        >
          {t('recentTasks.clearAll')}
        </button>
      </div>
      {clear.isError && (
        <p className="error-text recent-tasks__problem" role="alert">
          {t('app.error')}
        </p>
      )}
      <RecentTasksBody
        isPending={recent.isPending}
        isError={recent.isError}
        items={items}
        onChoose={onChoose}
      />
    </>
  );
}

function RecentTasksBody({
  isPending,
  isError,
  items,
  onChoose,
}: {
  isPending: boolean;
  isError: boolean;
  items: RecentTaskResponse[];
  onChoose: () => void;
}) {
  const { t } = useTranslation();
  if (isPending) return <LoadingPlaceholder rows={3} />;
  if (isError) {
    return (
      <p className="bell__empty" role="alert">
        {t('app.error')}
      </p>
    );
  }
  if (items.length === 0) return <p className="bell__empty">{t('recentTasks.empty')}</p>;
  return <RecentTaskList items={items} onChoose={onChoose} />;
}

/**
 * The entries as links. The first takes the focus when the list shows, so the keyboard starts in
 * it, unless the person moved the focus elsewhere while it loaded; ↑/↓ walk the entries, wrapping
 * at the ends, as the app's menus do.
 */
function RecentTaskList({
  items,
  onChoose,
}: {
  items: RecentTaskResponse[];
  onChoose: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useHeightOfFirstEntries(list, ENTRIES_SHOWN);
  useEffect(() => {
    const active = document.activeElement;
    const stillHere =
      active === null ||
      active === document.body ||
      list.current?.closest('.recent-tasks')?.contains(active) === true;
    if (stillHere) list.current?.querySelector<HTMLAnchorElement>('a')?.focus();
  }, []);

  const walk = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('a')];
    const current = links.indexOf(document.activeElement as HTMLAnchorElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    links[(current + step + links.length) % links.length]?.focus();
  };

  return (
    <ul className="bell__list recent-tasks__list" ref={list} onKeyDown={walk}>
      {items.map((task) => (
        <RecentTaskItem key={task.number} task={task} onChoose={onChoose} />
      ))}
    </ul>
  );
}

/**
 * Makes the list exactly as tall as its first `count` entries, so that many show whole and the
 * rest scroll. Measured, not a fixed height: a title takes one or two lines, and more at phone
 * width. Measured again whenever the list's width changes. The panel's own cap (70% of the
 * window) still applies on short screens.
 */
function useHeightOfFirstEntries(list: RefObject<HTMLUListElement | null>, count: number) {
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    const fit = () => {
      const last = element.children[count - 1];
      if (element.children.length <= count || !(last instanceof HTMLElement)) {
        element.style.maxHeight = '';
        return;
      }
      const height = last.getBoundingClientRect().bottom - element.getBoundingClientRect().top;
      element.style.maxHeight = `${Math.ceil(height)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, count]);
}

function RecentTaskItem({ task, onChoose }: { task: RecentTaskResponse; onChoose: () => void }) {
  const { t } = useTranslation();
  // "hoje às 10:12", as comments write their time: the same words for when it was opened.
  const when = useWhenText('comment');
  const classNames = ['recent-task'];
  if (task.isDelivered) classNames.push('recent-task--delivered');
  return (
    <li className={classNames.join(' ')}>
      <Link
        to="/tasks/$number"
        params={{ number: String(task.number) }}
        className="recent-task__link"
        style={typeColourStyle(task.typeColor)}
        onClick={onChoose}
      >
        <span className="recent-task__number">#{task.number}</span>
        <span className="recent-task__when">{when(task.openedAt)}</span>
        <span className="recent-task__title" title={task.title}>
          {task.title}
        </span>
        <span className="recent-task__context">
          {t('recentTasks.context', { board: task.boardName, stage: task.stageName })}
          {task.isDelivered && ` · ${t('recentTasks.delivered')}`}
        </span>
      </Link>
    </li>
  );
}
