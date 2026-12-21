// The new-task form's chips (docs/design/new-task/new-task.html), on the line under the title: the
// tags and Seguidor. Tipo and Projeto are on the header's line (NewTaskFields.tsx).
// Each tag chip has the task screen's small × (TaskTags.tsx) that takes the tag off, so a tag that
// came filled in from "Criar a partir desta" can go without opening the picker (owner, 2026-12-21).
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { tagsQuery } from '../queries.js';
import { Close, Tag } from './icons.js';
import type { NewTaskForm } from './newTaskForm.js';
import { NewTaskFollowers } from './NewTaskFollowers.js';
import { TagPicker } from './TagPicker.js';

type FormChange = (changes: Partial<NewTaskForm>) => void;

/** The tags and Seguidor, on the line under the title. */
export function NewTaskChips({ form, onChange }: { form: NewTaskForm; onChange: FormChange }) {
  return (
    <div className="new-task-chips">
      <TagChips form={form} onChange={onChange} />
      <NewTaskFollowers
        followerIds={form.followerIds}
        onChange={(followerIds) => onChange({ followerIds })}
      />
    </div>
  );
}

/** The tags chosen so far, then the "Tag" chip that opens the tag picker. */
function TagChips({ form, onChange }: { form: NewTaskForm; onChange: FormChange }) {
  const { t } = useTranslation();
  const tags = useQuery(tagsQuery);
  const chosen = form.tagIds.flatMap((id) => tags.data?.find((tag) => tag.id === id) ?? []);
  return (
    <>
      {chosen.map((tag) => (
        <span key={tag.id} className="new-task-chip new-task-chip--tag">
          <span style={tag.color ? { color: tag.color } : undefined}>
            <Tag />
          </span>
          {tag.name}
          <button
            type="button"
            className="tag-chip__remove"
            aria-label={t('taskTags.remove', { name: tag.name })}
            title={t('taskTags.remove', { name: tag.name })}
            onClick={() => onChange({ tagIds: form.tagIds.filter((id) => id !== tag.id) })}
          >
            <Close size={8} />
          </button>
        </span>
      ))}
      <TagPicker
        chosen={chosen}
        onChange={(tagIds) => onChange({ tagIds })}
        chip={{ text: t('newTask.tag'), className: 'new-task-chip new-task-chip--add' }}
      />
    </>
  );
}
