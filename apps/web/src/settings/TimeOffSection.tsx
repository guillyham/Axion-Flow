// Férias e folgas, in a person's editor (Configurações › Usuários, user request 2026-11-29):
// dated periods off, each with an optional note. "Adicionar férias ou folga" adds one; each has
// Editar and Remover, saved at once. Coming and current periods first; past ones stay below as
// history ("Anteriores"). Writing needs `people.edit`; everybody else only reads.
import type { TimeOffResponse, UserResponse } from '@rr/shared';
import { timeOffDays, timeOffProblems } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys, timeOffQuery } from '../queries.js';
import { AddForm, RowEditor, SaveError } from './SettingsForms.js';
import { TabState } from './TabState.js';
import { useListSave } from './useListSave.js';
import { formatDay, isPastPeriod, todayHere } from './workSchedule.js';

const refreshOf = (userId: string): readonly QueryFilters[] => [
  { queryKey: keys.timeOffOf(userId) },
];

type PeriodDraft = { startsOn: string; endsOn: string; note: string };

const EMPTY_PERIOD: PeriodDraft = { startsOn: '', endsOn: '', note: '' };

export function TimeOffSection({ person, mayEdit }: { person: UserResponse; mayEdit: boolean }) {
  const { t } = useTranslation();
  const periods = useQuery(timeOffQuery(person.id));
  if (!periods.data) return <TabState error={periods.error} />;

  const today = todayHere();
  const coming = periods.data.items.filter((period) => !isPastPeriod(period, today)).reverse();
  const past = periods.data.items.filter((period) => isPastPeriod(period, today));

  return (
    <section
      className="time-off"
      aria-label={t('settings.users.timeOff.of', { name: person.name })}
    >
      <div className="time-off__header">
        <h4 className="time-off__title">{t('settings.users.timeOff.title')}</h4>
        {mayEdit && <NewPeriodForm userId={person.id} />}
      </div>
      {periods.data.items.length === 0 && (
        <p className="time-off__empty">{t('settings.users.timeOff.empty')}</p>
      )}
      <PeriodList userId={person.id} periods={coming} mayEdit={mayEdit} />
      {past.length > 0 && (
        <>
          <h5 className="time-off__past-title">{t('settings.users.timeOff.past')}</h5>
          <PeriodList userId={person.id} periods={past} mayEdit={mayEdit} />
        </>
      )}
    </section>
  );
}

function PeriodList({
  userId,
  periods,
  mayEdit,
}: {
  userId: string;
  periods: readonly TimeOffResponse[];
  mayEdit: boolean;
}) {
  if (periods.length === 0) return null;
  return (
    <ul className="time-off__list">
      {periods.map((period) => (
        <PeriodRow key={period.id} userId={userId} period={period} mayEdit={mayEdit} />
      ))}
    </ul>
  );
}

function PeriodRow({
  userId,
  period,
  mayEdit,
}: {
  userId: string;
  period: TimeOffResponse;
  mayEdit: boolean;
}) {
  const { t } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);
  const remove = useListSave(() => api.removeTimeOff(userId, period.id), refreshOf(userId));
  const dates = { start: formatDay(period.startsOn), end: formatDay(period.endsOn) };
  const name = t('settings.users.timeOff.periodName', dates);

  if (isEditing) {
    return (
      <li className="time-off__row">
        <PeriodEditor
          userId={userId}
          period={period}
          name={name}
          onDone={() => setIsEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="time-off__row">
      <span className="time-off__dates">{t('settings.users.timeOff.period', dates)}</span>
      <span className="time-off__days">
        {t('settings.users.timeOff.days', { count: timeOffDays(period) })}
      </span>
      {period.note !== null && <span className="time-off__note">{period.note}</span>}
      {mayEdit && (
        <span className="time-off__actions">
          <button
            type="button"
            className="button button--outline settings-row__button"
            aria-label={t('settings.editOf', { name })}
            onClick={() => setIsEditing(true)}
          >
            {t('settings.edit')}
          </button>
          <button
            type="button"
            className="button button--ghost settings-row__button"
            aria-label={t('settings.users.timeOff.removeOf', dates)}
            disabled={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            {t('settings.users.timeOff.remove')}
          </button>
        </span>
      )}
      {/* A refused removal says why, instead of looking like a click that did nothing. */}
      <SaveError error={remove.error} />
    </li>
  );
}

function NewPeriodForm({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(EMPTY_PERIOD);
  const create = useListSave(
    () => api.addTimeOff(userId, { ...draft, note: noteOrNull(draft.note) }),
    refreshOf(userId),
  );
  const problems = periodProblems(draft);

  return (
    <AddForm
      title={t('settings.users.timeOff.new')}
      openLabel={t('settings.users.timeOff.add')}
      canSave={isComplete(draft) && problems.length === 0}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={(close) => create.mutate(undefined, { onSuccess: close })}
      onClose={() => {
        setDraft(EMPTY_PERIOD);
        create.reset();
      }}
    >
      <PeriodFields
        draft={draft}
        labelOf={(field) =>
          `${t(`settings.users.timeOff.${field}`)} — ${t('settings.users.timeOff.new')}`
        }
        onChange={setDraft}
      />
      <Problems problems={problems} />
    </AddForm>
  );
}

function PeriodEditor({
  userId,
  period,
  name,
  onDone,
}: {
  userId: string;
  period: TimeOffResponse;
  name: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<PeriodDraft>({
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    note: period.note ?? '',
  });
  const changes = periodChanges(period, draft);
  const save = useListSave(() => api.updateTimeOff(userId, period.id, changes), refreshOf(userId));
  const problems = periodProblems(draft);

  return (
    <RowEditor
      name={name}
      canSave={Object.keys(changes).length > 0 && isComplete(draft) && problems.length === 0}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <PeriodFields
        draft={draft}
        labelOf={(field) => `${t(`settings.users.timeOff.${field}`)} — ${name}`}
        onChange={setDraft}
      />
      <Problems problems={problems} />
    </RowEditor>
  );
}

/** Início, Fim and Observação, labelled for whose period they are. */
function PeriodFields({
  draft,
  labelOf,
  onChange,
}: {
  draft: PeriodDraft;
  labelOf: (field: keyof PeriodDraft) => string;
  onChange: (draft: PeriodDraft) => void;
}) {
  const { t } = useTranslation();
  const set = (fields: Partial<PeriodDraft>) => onChange({ ...draft, ...fields });
  return (
    <div className="time-off__fields">
      <label className="stacked-field">
        <span className="stacked-field__label">{t('settings.users.timeOff.startsOn')}</span>
        <input
          type="date"
          className="input"
          aria-label={labelOf('startsOn')}
          value={draft.startsOn}
          onChange={(event) => set({ startsOn: event.target.value })}
        />
      </label>
      <label className="stacked-field">
        <span className="stacked-field__label">{t('settings.users.timeOff.endsOn')}</span>
        <input
          type="date"
          className="input"
          aria-label={labelOf('endsOn')}
          value={draft.endsOn}
          min={draft.startsOn || undefined}
          onChange={(event) => set({ endsOn: event.target.value })}
        />
      </label>
      <label className="stacked-field time-off__note-field">
        <span className="stacked-field__label">
          {t('settings.users.timeOff.note')} ({t('settings.users.timeOff.optional')})
        </span>
        <input
          className="input"
          aria-label={labelOf('note')}
          placeholder={t('settings.users.timeOff.notePlaceholder')}
          maxLength={500}
          value={draft.note}
          onChange={(event) => set({ note: event.target.value })}
        />
      </label>
    </div>
  );
}

function Problems({ problems }: { problems: readonly string[] }) {
  const { t } = useTranslation();
  if (problems.length === 0) return null;
  return (
    <p className="error-text time-off__problem" role="alert">
      {problems.map((problem) => t(`settings.users.timeOff.problems.${problem}`)).join(' ')}
    </p>
  );
}

const isComplete = (draft: PeriodDraft) => draft.startsOn !== '' && draft.endsOn !== '';

function periodProblems(draft: PeriodDraft) {
  return isComplete(draft) ? timeOffProblems(draft) : [];
}

const noteOrNull = (note: string) => (note.trim() === '' ? null : note.trim());

/** Only what differs from the saved period, as `PATCH` takes it. */
function periodChanges(period: TimeOffResponse, draft: PeriodDraft) {
  const changes: { startsOn?: string; endsOn?: string; note?: string | null } = {};
  if (draft.startsOn !== period.startsOn) changes.startsOn = draft.startsOn;
  if (draft.endsOn !== period.endsOn) changes.endsOn = draft.endsOn;
  if (noteOrNull(draft.note) !== period.note) changes.note = noteOrNull(draft.note);
  return changes;
}
