// Tags in the task's summary (spec §20): each tag as a chip in its colour, then the dashed + that
// opens the tag picker (TagPicker.tsx). A pick shows at once and saves the task's whole tag list
// (`PUT /tasks/:number/tags`); a refusal puts back what the server holds and says why.
// For people who may edit the task, each chip has a small × at its top right that takes that tag
// off in one click (owner request 2026-12-09), through the same whole-list save, so the event and
// the task's history are the picker's.
import type { TaskResponse, TaskTagResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Close, Tag } from '../components/icons.js';
import { TagPicker } from '../components/TagPicker.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';

export function TaskTags({ task }: { task: TaskResponse }) {
  const { t } = useTranslation();
  const save = useSaveTaskTags(task);
  const focus = useFocusAfterRemoval(task.tags);

  const remove = (index: number) => {
    const removed = task.tags[index]!;
    focus.rememberRemovalAt(index);
    save.mutate(task.tags.filter((tag) => tag.id !== removed.id).map((tag) => tag.id));
  };

  return (
    <div className="task-tags" ref={focus.box}>
      {task.tags.length > 0 && (
        <ul
          className={
            task.canEdit ? 'task-tags__list task-tags__list--removable' : 'task-tags__list'
          }
          aria-label={t('taskTags.list')}
        >
          {task.tags.map((tag, index) => (
            <li key={tag.id} className="tag-chip">
              <span style={tag.color ? { color: tag.color } : undefined}>
                <Tag />
              </span>
              {tag.name}
              {task.canEdit && (
                <button
                  type="button"
                  className="tag-chip__remove"
                  aria-label={t('taskTags.remove', { name: tag.name })}
                  title={t('taskTags.remove', { name: tag.name })}
                  onClick={() => remove(index)}
                >
                  <Close size={8} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {task.canEdit && (
        <TagPicker
          taskNumber={task.number}
          chosen={task.tags}
          onChange={(tagIds) => save.mutate(tagIds)}
        />
      )}
      {!task.canEdit && task.tags.length === 0 && (
        <span className="task-summary__empty">{t('taskTags.none')}</span>
      )}
      {save.error && (
        <p className="error-text" role="alert">
          {t('taskTags.saveFailed', { message: save.error.message })}
        </p>
      )}
    </div>
  );
}

/**
 * After a × the focus would fall to the page with its button gone: it goes on to the × that took
 * the removed tag's place, or to the + when no tag follows.
 */
function useFocusAfterRemoval(tags: readonly TaskTagResponse[]) {
  const box = useRef<HTMLDivElement>(null);
  const removedAt = useRef<number | null>(null);
  useEffect(() => {
    const index = removedAt.current;
    if (index === null || !box.current) return;
    removedAt.current = null;
    const removeButtons = box.current.querySelectorAll<HTMLButtonElement>('.tag-chip__remove');
    const next = removeButtons[index] ?? box.current.querySelector<HTMLButtonElement>('.round-add');
    next?.focus();
  }, [tags]);
  return {
    box,
    rememberRemovalAt: (index: number) => {
      removedAt.current = index;
    },
  };
}

/** Saves the task's tags, showing them first; the server's answer replaces the cached task. */
function useSaveTaskTags(task: TaskResponse) {
  const queryClient = useQueryClient();
  const taskKey = keys.task(task.number);
  return useMutation({
    mutationFn: (tagIds: string[]) => api.setTaskTags(task.number, { tagIds }),
    onMutate: (tagIds) => {
      const known = new Map<string, TaskTagResponse>(task.tags.map((tag) => [tag.id, tag]));
      for (const tag of queryClient.getQueryData<TaskTagResponse[]>(keys.tags) ?? []) {
        known.set(tag.id, tag);
      }
      const shown = tagIds.flatMap((id) => known.get(id) ?? []);
      queryClient.setQueryData<TaskResponse>(taskKey, (current) =>
        current ? { ...current, tags: shown } : current,
      );
    },
    onSuccess: (updated) => {
      ownWrites.rememberTaskSaved({ number: task.number, boardId: task.boardId });
      queryClient.setQueryData(taskKey, updated);
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(task.boardId) });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: taskKey }),
  });
}
