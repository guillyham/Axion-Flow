// Configurações › Tags: the company-wide labels people put on tasks (spec §20), with a colour.
// Archived tags stay on the tasks that carry them and cannot be put on new ones.
import type { TagResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys, tagsQuery } from '../queries.js';
import { changesFrom, hasChanges } from './changes.js';
import { ColorField } from './ColorField.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { SettingsRow } from './SettingsRow.js';
import { TabState } from './TabState.js';
import { useListSave } from './useListSave.js';

// Tasks show their tags' names and colours, so they are read again too.
const REFRESH: readonly QueryFilters[] = [{ queryKey: keys.tags }, { queryKey: keys.tasks }];

export function TagsTab() {
  const { t } = useTranslation();
  const tags = useQuery(tagsQuery);
  if (!tags.data) return <TabState error={tags.error} />;
  return (
    <SettingsList
      title={t('settings.tabs.tags')}
      hint={t('settings.tags.hint')}
      addForm={<NewTagForm />}
      items={tags.data}
      isArchived={(tag) => tag.isArchived}
      searchText={(tag) => [tag.name]}
      emptyText={t('settings.tags.empty')}
      renderRow={(tag) => (
        <SettingsRow
          key={tag.id}
          name={tag.name}
          color={tag.color}
          isArchived={tag.isArchived}
          setArchived={(isArchived) => api.updateTag(tag.id, { isArchived })}
          refresh={REFRESH}
          renderEditor={(close) => <TagEditor tag={tag} onDone={close} />}
        />
      )}
    />
  );
}

function NewTagForm() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const create = useListSave(api.createTag, REFRESH);

  const submit = (close: () => void) =>
    create.mutate({ name: name.trim(), color }, { onSuccess: close });
  const empty = () => {
    setName('');
    setColor(null);
    create.reset();
  };

  return (
    <AddForm
      title={t('settings.tags.new')}
      openLabel={t('settings.tags.add')}
      onClose={empty}
      canSave={name.trim() !== ''}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={submit}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.tags.new')}</span>
        <input
          className="input"
          aria-label={t('settings.tags.newName')}
          placeholder={t('settings.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="stacked-field">
        <span className="stacked-field__label">{t('settings.color')}</span>
        <ColorField
          value={color}
          onChange={setColor}
          label={t('settings.colorOf', { name: t('settings.tags.new') })}
          clearLabel={t('settings.noColorOf', { name: t('settings.tags.new') })}
        />
      </div>
    </AddForm>
  );
}

function TagEditor({ tag, onDone }: { tag: TagResponse; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);
  const changes = changesFrom(tag, { name: name.trim(), color });
  const save = useListSave(() => api.updateTag(tag.id, changes), REFRESH);

  return (
    <RowEditor
      name={tag.name}
      canSave={hasChanges(changes) && name.trim() !== ''}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <ColorField
        value={color}
        onChange={setColor}
        label={t('settings.colorOf', { name: tag.name })}
        clearLabel={t('settings.noColorOf', { name: tag.name })}
      />
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: tag.name })}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
    </RowEditor>
  );
}
