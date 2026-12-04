// The new-task form's chips (docs/design/new-task/new-task.html). Tipo "no projeto" Projeto read
// on the header's line, after the board and column (owner's sketch, 2026-12-04): NewTaskKind. The
// tags and Seguidor stay on the line under the title: NewTaskChips. Tipo and Projeto are the
// searchable pickers (SearchPicker.tsx) in a chip's look.
// Tipo is required: picking it picks the flow, so the dialog decides what else changes (`withType`).
// Projeto is required too (owner decision 2026-12-04, docs/features.md "Projeto obrigatório"): it
// offers no "Sem projeto" and no × to clear it, and when creating was refused for want of one, the
// chip is followed by a message saying so.
import type { TaskTypeResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { clientsQuery, projectsQuery, tagsQuery } from '../queries.js';
import { isClosedProject, isHiddenType, pickable } from '../settings/listFilter.js';
import { Folder, Tag } from './icons.js';
import type { NewTaskForm } from './newTaskForm.js';
import { NewTaskFollowers } from './NewTaskFollowers.js';
import { projectsByClient } from './projectGroups.js';
import { SearchPicker } from './SearchPicker.js';
import { TagPicker } from './TagPicker.js';
import { TypeOption } from './TypeOption.js';

type FormChange = (changes: Partial<NewTaskForm>) => void;

/** Tipo "no projeto" Projeto, for the header's line. */
export function NewTaskKind({
  form,
  types,
  onChange,
  onTypeChange,
  isMissingProject,
}: {
  form: NewTaskForm;
  types: readonly TaskTypeResponse[];
  onChange: FormChange;
  onTypeChange: (typeId: string) => void;
  /** Creating was refused for want of a project: the project chip says so. */
  isMissingProject: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="new-task-chips new-task-chips--kind">
      <TypeChip form={form} types={types} onTypeChange={onTypeChange} />
      <span className="new-task-chips__word">{t('newTask.inProject')}</span>
      <ProjectChip form={form} onChange={onChange} isMissing={isMissingProject} />
    </div>
  );
}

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

function ProjectChip({
  form,
  onChange,
  isMissing,
}: {
  form: NewTaskForm;
  onChange: FormChange;
  isMissing: boolean;
}) {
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
      {isMissing && form.projectId === null && (
        <span className="new-task-chips__missing" role="alert">
          {t('newTask.projectRequired')}
        </span>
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
