// Configurações › Tipos: the company's task types with their colour and short name (the [TAG] of
// a follow-up's title, spec §22; this used to be "Siglas dos tipos" in Automações), and their kind
// of work for the sprint's Capacidade. Archiving a type is its `isHidden`, the same flag the
// Runrun.it import sets.
import {
  TASK_TYPE_DEFAULT_EFFORT_MINUTES,
  TASK_TYPE_SHORT_NAME_MAX,
  type TaskTypeResponse,
  type TaskTypeWorkKind,
} from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { followupTag } from '../components/ruleChain.js';
import { keys, taskTypesQuery } from '../queries.js';
import { formatEstimateInput, parseEstimate } from '../task/estimate.js';
import { HoursField } from '../time/HoursField.js';
import { changesFrom, hasChanges } from './changes.js';
import { ColorField } from './ColorField.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { TypeRow } from './TypeRow.js';
import { useListSave } from './useListSave.js';
import { WorkKindField } from './WorkKindField.js';

// Board chain rules carry their follow-ups' short names, so they are read again too.
const REFRESH: readonly QueryFilters[] = [
  { queryKey: keys.taskTypes },
  { predicate: (query) => query.queryKey[0] === 'board' && query.queryKey[2] === 'chain-rules' },
];

/** The tag a follow-up gets while the short-name box is blank, shown in it as its placeholder. */
function defaultTag(name: string, workKind: TaskTypeWorkKind | null): string {
  return followupTag({ typeName: name, shortName: null, workKind });
}

/** What is typed in a short-name box, as the API takes it: blank is "none". */
function shortNameOf(text: string): string | null {
  return text.trim() === '' ? null : text.trim();
}

export function TypesTab() {
  const { t } = useTranslation();
  const types = useQuery(taskTypesQuery);
  return (
    <SettingsList
      title={t('settings.tabs.types')}
      hint={t('settings.types.hint')}
      addForm={<NewTypeForm />}
      items={types.data}
      loadError={types.error}
      isArchived={(type) => type.isHidden}
      searchText={(type) => [type.name, type.shortName]}
      emptyText={t('settings.types.empty')}
      columns={[
        { key: 'type', label: t('settings.name') },
        { key: 'effort', label: t('settings.types.standardEffort') },
        { key: 'workKind', label: t('settings.types.workKind') },
        { key: 'actions', label: t('settings.actions'), isHidden: true },
      ]}
      renderRow={(type) => (
        <TypeRow
          key={type.id}
          type={type}
          refresh={REFRESH}
          renderEditor={(close) => <TypeEditor type={type} onDone={close} />}
        />
      )}
    />
  );
}

function NewTypeForm() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [workKind, setWorkKind] = useState<TaskTypeWorkKind | null>(null);
  const [effortText, setEffortText] = useState(
    formatEstimateInput(TASK_TYPE_DEFAULT_EFFORT_MINUTES),
  );
  const standardEffortMinutes = parseEstimate(effortText);
  const create = useListSave(api.createTaskType, REFRESH);

  const submit = (close: () => void) => {
    if (typeof standardEffortMinutes !== 'number') return;
    create.mutate(
      {
        name: name.trim(),
        shortName: shortNameOf(shortName),
        color,
        standardEffortMinutes,
        workKind,
      },
      { onSuccess: close },
    );
  };
  const empty = () => {
    setName('');
    setShortName('');
    setColor(null);
    setWorkKind(null);
    setEffortText(formatEstimateInput(TASK_TYPE_DEFAULT_EFFORT_MINUTES));
    create.reset();
  };

  return (
    <AddForm
      title={t('settings.types.new')}
      openLabel={t('settings.types.add')}
      onClose={empty}
      canSave={name.trim() !== '' && typeof standardEffortMinutes === 'number'}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={submit}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.types.new')}</span>
        <input
          className="input"
          aria-label={t('settings.types.newName')}
          placeholder={t('settings.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="stacked-field settings-add__short">
        <span className="stacked-field__label">{t('settings.types.shortName')}</span>
        <input
          className="input"
          aria-label={t('settings.types.newShortName')}
          placeholder={defaultTag(name, workKind)}
          maxLength={TASK_TYPE_SHORT_NAME_MAX}
          value={shortName}
          onChange={(event) => setShortName(event.target.value)}
        />
      </label>
      <StandardEffortField
        label={t('settings.types.standardEffort')}
        text={effortText}
        onChange={setEffortText}
      />
      <WorkKindField
        label={t('settings.types.newWorkKind')}
        value={workKind}
        onChange={setWorkKind}
      />
      <div className="stacked-field">
        <span className="stacked-field__label">{t('settings.color')}</span>
        <ColorField
          value={color}
          onChange={setColor}
          label={t('settings.colorOf', { name: t('settings.types.new') })}
          clearLabel={t('settings.noColorOf', { name: t('settings.types.new') })}
        />
      </div>
    </AddForm>
  );
}

function TypeEditor({ type, onDone }: { type: TaskTypeResponse; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(type.name);
  const [shortName, setShortName] = useState(type.shortName ?? '');
  const [color, setColor] = useState(type.color);
  const [workKind, setWorkKind] = useState(type.workKind);
  const [effortText, setEffortText] = useState(formatEstimateInput(type.standardEffortMinutes));
  const standardEffortMinutes = parseEstimate(effortText);
  const current = {
    name: type.name,
    shortName: type.shortName,
    color: type.color,
    standardEffortMinutes: type.standardEffortMinutes ?? TASK_TYPE_DEFAULT_EFFORT_MINUTES,
    workKind: type.workKind,
  };
  const changes = changesFrom(current, {
    name: name.trim(),
    shortName: shortNameOf(shortName),
    color,
    standardEffortMinutes:
      typeof standardEffortMinutes === 'number'
        ? standardEffortMinutes
        : current.standardEffortMinutes,
    workKind,
  });
  const save = useListSave(() => api.updateTaskType(type.id, changes), REFRESH);

  return (
    <RowEditor
      name={type.name}
      canSave={
        hasChanges(changes) && name.trim() !== '' && typeof standardEffortMinutes === 'number'
      }
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <ColorField
        value={color}
        onChange={setColor}
        label={t('settings.colorOf', { name: type.name })}
        clearLabel={t('settings.noColorOf', { name: type.name })}
      />
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: type.name })}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      <input
        className="input settings-row__short-input"
        aria-label={t('settings.types.shortNameOf', { type: type.name })}
        placeholder={defaultTag(name, workKind)}
        maxLength={TASK_TYPE_SHORT_NAME_MAX}
        value={shortName}
        onChange={(event) => setShortName(event.target.value)}
      />
      <StandardEffortField
        label={t('settings.types.standardEffortOf', { name: type.name })}
        text={effortText}
        onChange={setEffortText}
      />
      <WorkKindField
        label={t('settings.types.workKindOf', { name: type.name })}
        value={workKind}
        onChange={setWorkKind}
      />
    </RowEditor>
  );
}

function StandardEffortField({
  label,
  text,
  onChange,
}: {
  label: string;
  text: string;
  onChange: (text: string) => void;
}) {
  const { t } = useTranslation();
  const isInvalid = typeof parseEstimate(text) !== 'number';
  return (
    <label className="stacked-field type-effort-field">
      <span className="stacked-field__label">{t('settings.types.standardEffort')}</span>
      <HoursField
        className="input"
        aria-label={label}
        aria-invalid={isInvalid || undefined}
        value={text}
        onValueChange={onChange}
        required
      />
      {isInvalid && <span className="error-text">{t('estimate.invalid')}</span>}
    </label>
  );
}
