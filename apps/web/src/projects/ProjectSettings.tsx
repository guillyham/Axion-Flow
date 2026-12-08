// The project page's Configurações: the project's own fields (Nome, Cliente in the app's
// searchable select, SelectField.tsx, and the two dates), its Visibilidade
// (ProjectVisibility.tsx), and closing or reopening it. Only people with the "clientes e
// projetos" switch get this tab (ProjectPage leaves it out for everyone else); the server checks
// the same switch on every change. The description is still edited in its own tab, Descrição.
//
// Closing a project is the same thing as Arquivar in Configurações › Projetos (`isClosed`): it
// dates the project ("Data de entrega"), drops it out of the new-task and task project pickers,
// and keeps its tasks as they are, open ones included.
import type { ProjectDetailResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../components/SelectField.js';
import { formatMomentDay } from '../lists/listDates.js';
import { clientsQuery } from '../queries.js';
import { changesFrom, hasChanges } from '../settings/changes.js';
import { CloseProjectDialog } from './CloseProjectDialog.js';
import { ProjectVisibility } from './ProjectVisibility.js';
import { useProjectChange } from './useProjectChange.js';

export function ProjectSettings({ project }: { project: ProjectDetailResponse }) {
  const [pickerContainer, setPickerContainer] = useState<HTMLDivElement | null>(null);
  return (
    <div className="project-settings">
      <div className="project-settings__main">
        <ProjectFieldsForm project={project} />
        <ProjectVisibility project={project} pickerContainer={pickerContainer} />
        <ProjectClosing project={project} />
      </div>
      <div className="project-settings__access" ref={setPickerContainer} />
    </div>
  );
}

/** An empty date field is "no date". */
const dayOrNull = (value: string) => (value === '' ? null : value);

function ProjectFieldsForm({ project }: { project: ProjectDetailResponse }) {
  const { t } = useTranslation();
  const clients = useQuery(clientsQuery);
  const save = useProjectChange(project.id);
  const clientFieldId = useId();
  const [name, setName] = useState(project.name);
  const [clientId, setClientId] = useState(project.clientId);
  const [startsOn, setStartsOn] = useState(project.startsOn ?? '');
  const [desiredDueOn, setDesiredDueOn] = useState(project.desiredDueOn ?? '');

  const changes = changesFrom(project, {
    name: name.trim(),
    clientId,
    startsOn: dayOrNull(startsOn),
    desiredDueOn: dayOrNull(desiredDueOn),
  });
  const canSave = hasChanges(changes) && name.trim() !== '' && !save.isPending;
  // Active clients, and the project's own even when it is archived, so the field never goes blank.
  const shownClients = (clients.data ?? []).filter(
    (client) => client.isActive || client.id === project.clientId,
  );
  // While the clients load, the project's own client is the only choice.
  const clientChoices =
    shownClients.length === 0
      ? [{ value: project.clientId, label: project.clientName }]
      : shownClients.map((client) => ({ value: client.id, label: client.name }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) save.mutate(changes);
  };

  return (
    <section className="project-settings__section" aria-labelledby="project-settings-fields">
      <h2 className="project-settings__heading" id="project-settings-fields">
        {t('projects.settings.fields')}
      </h2>
      <form className="project-settings__form" onSubmit={submit}>
        <label className="form-field">
          {t('projects.settings.name')}
          <input
            className="input"
            required
            maxLength={255}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {/* A div, not a wrapping label: a click on the open list must not reach the field. */}
        <div className="form-field">
          <label htmlFor={clientFieldId}>{t('projects.settings.client')}</label>
          <SelectField
            id={clientFieldId}
            label={t('projects.settings.client')}
            value={clientId}
            choices={clientChoices}
            onChange={setClientId}
          />
        </div>
        <div className="project-settings__dates">
          <label className="form-field">
            {t('projects.settings.startsOn')}
            <input
              className="input"
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
          </label>
          <label className="form-field">
            {t('projects.settings.desiredDueOn')}
            <input
              className="input"
              type="date"
              value={desiredDueOn}
              onChange={(event) => setDesiredDueOn(event.target.value)}
            />
          </label>
        </div>
        {save.isError && (
          <p className="error-text" role="alert">
            {t('projects.settings.saveFailed', { message: save.error.message })}
          </p>
        )}
        <div className="project-settings__actions">
          {save.isSuccess && !hasChanges(changes) && (
            <span className="project-settings__saved" role="status">
              {t('projects.settings.saved')}
            </span>
          )}
          <button type="submit" className="button" disabled={!canSave}>
            {t('projects.settings.save')}
          </button>
        </div>
      </form>
    </section>
  );
}

function ProjectClosing({ project }: { project: ProjectDetailResponse }) {
  const { t } = useTranslation();
  const change = useProjectChange(project.id);
  const [isAsking, setIsAsking] = useState(false);

  return (
    <section className="project-settings__section" aria-labelledby="project-settings-closing">
      <h2 className="project-settings__heading" id="project-settings-closing">
        {project.isClosed ? t('projects.settings.reopenHeading') : t('projects.settings.close')}
      </h2>
      {project.isClosed ? (
        <>
          <p className="project-settings__hint">
            {project.closedAt
              ? t('projects.settings.closedOn', { day: formatMomentDay(project.closedAt) })
              : t('projects.settings.closedNoDay')}{' '}
            {t('projects.settings.reopenExplanation')}
          </p>
          <div className="project-settings__actions project-settings__actions--start">
            <button
              type="button"
              className="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ isClosed: false })}
            >
              {t('projects.settings.reopen')}
            </button>
          </div>
          {change.isError && (
            <p className="error-text" role="alert">
              {t('projects.settings.saveFailed', { message: change.error.message })}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="project-settings__hint">{t('projects.settings.closeExplanation')}</p>
          <div className="project-settings__actions project-settings__actions--start">
            <button
              type="button"
              className="button button--danger"
              onClick={() => setIsAsking(true)}
            >
              {t('projects.settings.close')}
            </button>
          </div>
        </>
      )}
      {isAsking && <CloseProjectDialog project={project} onClose={() => setIsAsking(false)} />}
    </section>
  );
}
