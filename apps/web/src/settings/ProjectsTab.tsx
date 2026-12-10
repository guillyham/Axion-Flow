// Configurações › Projetos: the company's projects, each under a client. Archiving a project is
// its `isClosed`; a closed project leaves the pickers and stays on its tasks. A project needs a
// client, so with no active client the tab says to create one first.
import type { ClientResponse, ProjectResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { clientsQuery, keys, projectsQuery } from '../queries.js';
import { changesFrom, hasChanges } from './changes.js';
import { pickable } from './listFilter.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { SettingsRow } from './SettingsRow.js';
import { useListSave } from './useListSave.js';

// The Clientes tab counts each client's projects.
const REFRESH: readonly QueryFilters[] = [{ queryKey: keys.projects }];

const isArchivedClient = (client: ClientResponse) => !client.isActive;

export function ProjectsTab() {
  const { t } = useTranslation();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  // The rows and the new project's form name the clients, so they wait for both lists.
  const allClients = clients.data;
  const clientName = new Map((allClients ?? []).map((client) => [client.id, client.name]));

  return (
    <SettingsList
      title={t('settings.tabs.projects')}
      hint={t('settings.projects.hint')}
      addForm={allClients && <NewProjectForm clients={allClients} />}
      items={allClients ? projects.data : undefined}
      loadError={projects.error ?? clients.error}
      isArchived={(project) => project.isClosed}
      searchText={(project) => [project.name, clientName.get(project.clientId) ?? null]}
      emptyText={t('settings.projects.empty')}
      renderRow={(project) => (
        <SettingsRow
          key={project.id}
          name={project.name}
          details={clientName.get(project.clientId)}
          isArchived={project.isClosed}
          setArchived={(isClosed) => api.updateProject(project.id, { isClosed })}
          refresh={REFRESH}
          renderEditor={(close) => (
            <ProjectEditor project={project} clients={allClients ?? []} onDone={close} />
          )}
        />
      )}
    />
  );
}

/**
 * The client picker of a project, a searchable select (SelectField.tsx): active clients, and the
 * project's own even if archived.
 */
function ClientSelect({
  clients,
  value,
  label,
  onChange,
}: {
  clients: readonly ClientResponse[];
  value: string;
  label: string;
  onChange: (clientId: string) => void;
}) {
  const { t } = useTranslation();
  const offered = pickable(clients, isArchivedClient, value === '' ? null : value);
  const choices: SelectChoice[] = offered.map((client) => ({
    value: client.id,
    label: client.name,
  }));
  return (
    <SelectField
      label={label}
      value={value}
      choices={choices}
      placeholder={t('settings.projects.pickClient')}
      onChange={onChange}
    />
  );
}

function NewProjectForm({ clients }: { clients: readonly ClientResponse[] }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const create = useListSave(api.createProject, REFRESH);

  if (!clients.some((client) => client.isActive)) {
    return <p className="settings-list__empty">{t('settings.projects.needsClient')}</p>;
  }

  return (
    <AddForm
      title={t('settings.projects.new')}
      openLabel={t('settings.projects.add')}
      canSave={name.trim() !== '' && clientId !== ''}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={(close) => create.mutate({ name: name.trim(), clientId }, { onSuccess: close })}
      onClose={() => {
        setName('');
        setClientId('');
        create.reset();
      }}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.projects.new')}</span>
        <input
          className="input"
          aria-label={t('settings.projects.newName')}
          placeholder={t('settings.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="stacked-field settings-add__client">
        <span className="stacked-field__label">{t('settings.projects.client')}</span>
        <ClientSelect
          clients={clients}
          value={clientId}
          label={t('settings.projects.newClient')}
          onChange={setClientId}
        />
      </div>
    </AddForm>
  );
}

function ProjectEditor({
  project,
  clients,
  onDone,
}: {
  project: ProjectResponse;
  clients: readonly ClientResponse[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(project.name);
  const [clientId, setClientId] = useState(project.clientId);
  const changes = changesFrom(project, { name: name.trim(), clientId });
  const save = useListSave(() => api.updateProject(project.id, changes), REFRESH);

  return (
    <RowEditor
      name={project.name}
      canSave={hasChanges(changes) && name.trim() !== ''}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: project.name })}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      <div className="settings-row__client">
        <ClientSelect
          clients={clients}
          value={clientId}
          label={t('settings.projects.clientOf', { name: project.name })}
          onChange={setClientId}
        />
      </div>
    </RowEditor>
  );
}
