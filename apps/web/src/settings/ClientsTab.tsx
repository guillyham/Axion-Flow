// Configurações › Clientes: the company's clients, with how many projects each has. Archiving a
// client is its `isActive: false`; an archived client gets no new projects (the Projetos tab
// leaves it out of its picker) and keeps the ones it has.
import type { ClientResponse, ProjectResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { clientsQuery, keys, projectsQuery } from '../queries.js';
import { changesFrom, hasChanges } from './changes.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { SettingsRow } from './SettingsRow.js';
import { useListSave } from './useListSave.js';

const REFRESH: readonly QueryFilters[] = [{ queryKey: keys.clients }];

function projectCounts(projects: readonly ProjectResponse[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const project of projects) {
    counts.set(project.clientId, (counts.get(project.clientId) ?? 0) + 1);
  }
  return counts;
}

export function ClientsTab() {
  const { t } = useTranslation();
  const clients = useQuery(clientsQuery);
  const projects = useQuery(projectsQuery);
  // The rows say how many projects each client has, so they wait for both lists.
  const counts = projects.data ? projectCounts(projects.data) : undefined;

  return (
    <SettingsList
      title={t('settings.tabs.clients')}
      hint={t('settings.clients.hint')}
      addForm={<NewClientForm />}
      items={counts ? clients.data : undefined}
      loadError={clients.error ?? projects.error}
      isArchived={(client) => !client.isActive}
      searchText={(client) => [client.name]}
      emptyText={t('settings.clients.empty')}
      renderRow={(client) => (
        <SettingsRow
          key={client.id}
          name={client.name}
          details={t('settings.clients.projects', { count: counts?.get(client.id) ?? 0 })}
          isArchived={!client.isActive}
          setArchived={(isArchived) => api.updateClient(client.id, { isActive: !isArchived })}
          refresh={REFRESH}
          renderEditor={(close) => <ClientEditor client={client} onDone={close} />}
        />
      )}
    />
  );
}

function NewClientForm() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const create = useListSave(api.createClient, REFRESH);

  return (
    <AddForm
      title={t('settings.clients.new')}
      openLabel={t('settings.clients.add')}
      canSave={name.trim() !== ''}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={(close) => create.mutate({ name: name.trim() }, { onSuccess: close })}
      onClose={() => {
        setName('');
        create.reset();
      }}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.clients.new')}</span>
        <input
          className="input"
          aria-label={t('settings.clients.newName')}
          placeholder={t('settings.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    </AddForm>
  );
}

function ClientEditor({ client, onDone }: { client: ClientResponse; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(client.name);
  const changes = changesFrom(client, { name: name.trim() });
  const save = useListSave(() => api.updateClient(client.id, changes), REFRESH);

  return (
    <RowEditor
      name={client.name}
      canSave={hasChanges(changes) && name.trim() !== ''}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: client.name })}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
    </RowEditor>
  );
}
