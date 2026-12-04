// The project page's Descrição: the project's description in the task screen's rich-text editor
// (task/Description.tsx). People with the "clientes e projetos" switch get its Editar pencil and
// edit it there; everyone else reads it.
import type { ProjectDetailResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api.js';
import { can } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import { Description, EditDescriptionButton } from '../task/Description.js';

export function ProjectDescription({ project, me }: { project: ProjectDetailResponse; me: Me }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const mayEdit = can(me, 'lists.clients_and_projects');
  const { descriptionAutosaveMinutes } = usePreferences().preferences;

  const save = useMutation({
    mutationFn: (description: string | null) => api.updateProject(project.id, { description }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.project(project.id) }),
  });

  if (!mayEdit) {
    if (!project.description)
      return <p className="list-muted">{t('projects.page.noDescription')}</p>;
    // The same editor, showing only: a ticked box would be a change this person may not make.
    return (
      <RichTextEditor
        label={t('projects.page.tab.description')}
        placeholder=""
        value={project.description}
        isEditable={false}
        onChange={() => undefined}
      />
    );
  }

  return (
    <div className="project-description">
      {!isEditing && (
        <div className="project-description__tools">
          <EditDescriptionButton onClick={() => setIsEditing(true)} />
        </div>
      )}
      <Description
        description={project.description}
        placeholder={t('projects.page.descriptionPlaceholder')}
        canEdit
        isEditing={isEditing}
        onEditingChange={setIsEditing}
        onSave={(description) => save.mutate(description)}
        autosaveMinutes={descriptionAutosaveMinutes}
      />
      {save.isError && (
        <p className="error-text" role="alert">
          {t('projects.page.saveFailed', { message: save.error.message })}
        </p>
      )}
    </div>
  );
}
