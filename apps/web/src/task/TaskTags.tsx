// Tags in the task's summary (spec §20): each tag as a chip in its colour, then the dashed + that
// opens the tag picker (TagPicker.tsx). A pick shows at once and saves the task's whole tag list
// (`PUT /tasks/:number/tags`); a refusal puts back what the server holds and says why.
import type { TaskResponse, TaskTagResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Tag } from '../components/icons.js';
import { TagPicker } from '../components/TagPicker.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';

export function TaskTags({ task }: { task: TaskResponse }) {
  const { t } = useTranslation();
  const save = useSaveTaskTags(task);

  return (
    <div className="task-tags">
      {task.tags.length > 0 && (
        <ul className="task-tags__list" aria-label={t('taskTags.list')}>
          {task.tags.map((tag) => (
            <li key={tag.id} className="tag-chip">
              <span style={tag.color ? { color: tag.color } : undefined}>
                <Tag />
              </span>
              {tag.name}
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
