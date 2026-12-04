// The list that opens when "#" is typed in a description (taskLinkSuggestion.ts): the tasks the
// person sees whose number or title matches what follows the "#", most recently changed first.
// The arrows walk the list, Enter or a click inserts the link, Esc closes it. With no match,
// Enter is the editor's again (a new line).
// A filter row on top narrows a search by words: Este quadro (the board of the task being
// written), Abertas, Minhas. A search by number ignores them (the API does), so a known number is
// always found.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { forwardRef, useId, useImperativeHandle, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskLinkFilters } from '@rr/shared';
import { api } from '../api.js';
import { keys } from '../queries.js';
import {
  loadTaskLinkFilters,
  saveTaskLinkFilters,
  type TaskLinkFilterChoice,
} from './taskLinkFilterChoice.js';

export type TaskLinkPickerProps = {
  /** What follows the "#": a number or words of a title. */
  query: string;
  /** The board of the task being written; null hides Este quadro. */
  boardId: string | null;
  onPick: (number: number) => void;
};

export type TaskLinkPickerHandle = {
  /** The editor's key, while the list is open; true when the list used it. */
  onKeyDown: (event: KeyboardEvent) => boolean;
};

export const TaskLinkPicker = forwardRef<TaskLinkPickerHandle, TaskLinkPickerProps>(
  function TaskLinkPicker({ query, boardId, onPick }, ref) {
    const { t } = useTranslation();
    const listId = useId();
    const search = query.trim();
    const [choice, setChoice] = useState(loadTaskLinkFilters);
    const toggle = (name: keyof TaskLinkFilterChoice) => {
      const next = { ...choice, [name]: !choice[name] };
      setChoice(next);
      saveTaskLinkFilters(next);
    };
    const filters: TaskLinkFilters = {
      boardId: choice.isThisBoard && boardId !== null ? boardId : undefined,
      isOpen: choice.isOpen,
      isMine: choice.isMine,
    };
    const found = useQuery({
      queryKey: keys.taskLinkSearch(search, filters),
      queryFn: () => api.searchTaskLinks(search, filters),
      placeholderData: keepPreviousData,
    });
    const tasks = found.data?.items ?? [];
    const [activeIndex, setActiveIndex] = useState(0);
    // A new search starts at the top of its list.
    const [searchShown, setSearchShown] = useState(search);
    if (searchShown !== search) {
      setSearchShown(search);
      setActiveIndex(0);
    }

    useImperativeHandle(ref, () => ({
      onKeyDown(event) {
        if (tasks.length === 0) return false;
        if (event.key === 'ArrowDown') {
          setActiveIndex((activeIndex + 1) % tasks.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          setActiveIndex((activeIndex - 1 + tasks.length) % tasks.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          onPick(tasks[Math.min(activeIndex, tasks.length - 1)]!.number);
          return true;
        }
        return false;
      },
    }));

    return (
      <div className="task-link-picker">
        <div
          className="task-link-picker__filters"
          role="group"
          aria-label={t('richText.taskLink.filters')}
        >
          {boardId !== null && (
            <FilterButton
              label={t('richText.taskLink.thisBoard')}
              isOn={choice.isThisBoard}
              onToggle={() => toggle('isThisBoard')}
            />
          )}
          <FilterButton
            label={t('richText.taskLink.open')}
            isOn={choice.isOpen}
            onToggle={() => toggle('isOpen')}
          />
          <FilterButton
            label={t('richText.taskLink.mine')}
            isOn={choice.isMine}
            onToggle={() => toggle('isMine')}
          />
        </div>
        <ul
          id={listId}
          className="task-link-picker__list"
          role="listbox"
          aria-label={t('richText.taskLink.results')}
        >
          {tasks.map((task, index) => (
            <li
              key={task.number}
              role="option"
              aria-selected={index === activeIndex}
              className="task-link-picker__option"
              // mousedown, not click: the editor must keep its cursor until the link is in.
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(task.number);
              }}
            >
              <span className="task-link-picker__number">#{task.number}</span>
              <span className="task-link-picker__title">{task.title}</span>
            </li>
          ))}
        </ul>
        {tasks.length === 0 && (
          <p className="task-link-picker__empty" role="status">
            {found.isPending ? t('richText.taskLink.searching') : t('richText.taskLink.none')}
          </p>
        )}
      </div>
    );
  },
);

/** One filter of the row: pressed or not. */
function FilterButton({
  label,
  isOn,
  onToggle,
}: {
  label: string;
  isOn: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="task-link-picker__filter"
      aria-pressed={isOn}
      // mousedown kept from the editor: the cursor stays after the "#", so typing goes on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
    >
      {label}
    </button>
  );
}
