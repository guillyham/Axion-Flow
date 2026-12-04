// The line of chips under the new-task form's title (docs/design/new-task/new-task.html): Tipo,
// "no projeto" Projeto, the tags and Seguidor, read as one sentence. Tipo and Projeto are the
// searchable pickers (SearchPicker.tsx) in a chip's look; a chosen project can be cleared with ×.
// Tipo is required: picking it picks the flow, so the dialog decides what else changes (`withType`).
import type { TaskTypeResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { clientsQuery, projectsQuery, tagsQuery } from '../queries.js';
import { isClosedProject, isHiddenType, pickable } from '../settings/listFilter.js';
import { Close, Folder, Tag } from './icons.js';
import type { NewTaskForm } from './newTaskForm.js';
import { NewTaskFollowers } from './NewTaskFollowers.js';
import { projectsByClient } from './projectGroups.js';
import { SearchPicker } from './SearchPicker.js';
import { TagPicker } from './TagPicker.js';
import { TypeOption } from './TypeOption.js';

type FormChange = (changes: Partial<NewTaskForm>) => void;

export function NewTaskChips({
  form,
  types,
  onChange,
  onTypeChange,
}: {
  form: NewTaskForm;
  types: readonly TaskTypeResponse[];
  onChange: FormChange;
  onTypeChange: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="new-task-chips">
      <TypeChip form={form} types={types} onTypeChange={onTypeChange} />
      <span className="new-task-chips__word">{t('newTask.inProject')}</span>
      <ProjectChip form={form} onChange={onChange} />
      <TagChips form={form} onChange={onChange} />
      <NewTaskFollowers
        followerIds={form.followerIds}
        onChange={(followerIds) => onChange({ followerIds })}
      />
    </div>
  );
}

function TypeChip({
  form,
  types,
  onTypeChange,
}: {
  form: NewTaskForm;
  types: readonly TaskTypeResponse[];
  onTypeChange: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <>
      <span id={labelId} className="visually-hidden">
        {t('newTask.type')}
      </span>
      <SearchPicker
        labelId={labelId}
        label={t('newTask.type')}
        sections={[{ heading: null, options: pickable(types, isHiddenType, form.typeId) }]}
        chosenId={form.typeId}
        placeholder={t('newTask.type')}
        searchPlaceholder={t('picker.search')}
        onPick={onTypeChange}
        renderOption={(type) => <TypeOption type={type} />}
        fieldClassName="new-task-chip new-task-chip--type"
      />
    </>
  );
}

function ProjectChip({ form, onChange }: { form: NewTaskForm; onChange: FormChange }) {
  const { t } = useTranslation();
  const labelId = useId();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  const sections = projectsByClient(
    pickable(projects.data ?? [], isClosedProject, form.projectId),
    clients.data ?? [],
    t('newTask.projectGeneral'),
  );
  return (
    <span className="new-task-chips__project">
      <span id={labelId} className="visually-hidden">
        {t('newTask.project')}
      </span>
      <SearchPicker
        labelId={labelId}
        label={t('newTask.project')}
        sections={sections}
        chosenId={form.projectId}
        placeholder={t('newTask.projectPlaceholder')}
        searchPlaceholder={t('picker.searchProjects')}
        onPick={(projectId) => onChange({ projectId })}
        fieldClassName="new-task-chip new-task-chip--project"
        fieldIcon={<Folder />}
      />
      {form.projectId !== null && (
        <button
          type="button"
          className="new-task-chips__clear"
          aria-label={t('newTask.clearProject')}
          title={t('newTask.clearProject')}
          onClick={() => onChange({ projectId: null })}
        >
          <Close />
        </button>
      )}
    </span>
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
