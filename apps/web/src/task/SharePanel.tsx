// The inside of the share dialog (ShareTaskDialog): a searchable checklist of the company's active
// people (GET /tasks/:number/share-people), a note, and "Compartilhar". People who cannot see the
// task say so; sending to any of them first asks, in the dialog, whether they may become followers
// (the server's rule, commands/task-shares.ts). Someone who sees the task only as a follower
// cannot add followers, so for them those people are greyed out.
import { foldedForSearch, TASK_SHARE_NOTE_MAX, type SharePersonResponse } from '@rr/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { sharePeopleQuery } from '../queries.js';
import { Avatar } from './Avatar.js';

export function SharePanel({
  taskNumber,
  canOpenBoard,
  onShared,
  onCancel,
}: {
  taskNumber: number;
  canOpenBoard: boolean;
  /** After the share: the receivers' names, as one phrase ("Ana e Bia"). */
  onShared: (names: string) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const people = useQuery(sharePeopleQuery(taskNumber));
  const [search, setSearch] = useState('');
  const [chosenIds, setChosenIds] = useState<readonly string[]>([]);
  const [note, setNote] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  // People the server said cannot see the task, though the list read earlier said they could.
  const [refusedIds, setRefusedIds] = useState<readonly string[]>([]);

  const everyone = people.data ?? [];
  const chosen = chosenIds.flatMap((id) => everyone.find((person) => person.id === id) ?? []);
  const unseen = chosen.filter((person) => !person.seesTask || refusedIds.includes(person.id));
  const namesOf = (list: readonly SharePersonResponse[]) =>
    new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
      list.map((person) => person.name),
    );

  const share = useMutation({
    mutationFn: (addAsFollowers: boolean) =>
      api.shareTask(taskNumber, {
        userIds: chosen.map((person) => person.id),
        note: note.trim() === '' ? null : note,
        ...(addAsFollowers ? { addAsFollowers: true } : {}),
      }),
    onSuccess: () => onShared(namesOf(chosen)),
    onError: (error) => {
      // Someone lost access to the task since the list was read: ask about them now.
      if (!needsFollowers(error)) return;
      setRefusedIds(refusedUserIds(error));
      setIsAsking(true);
    },
  });

  const toggle = (personId: string, isChosen: boolean) => {
    setIsAsking(false);
    setChosenIds((current) =>
      isChosen ? [...current, personId] : current.filter((id) => id !== personId),
    );
  };
  const send = () => {
    if (unseen.length > 0 && !isAsking) setIsAsking(true);
    else share.mutate(unseen.length > 0);
  };

  const noteTooLong = note.length > TASK_SHARE_NOTE_MAX;
  const folded = foldedForSearch(search.trim());
  const shown = everyone.filter((person) => foldedForSearch(person.name).includes(folded));

  return (
    <>
      <div className="modal__body task-share">
        <input
          type="text"
          className="input"
          aria-label={t('taskShare.search')}
          placeholder={t('picker.search')}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="task-share__people" role="group" aria-label={t('taskShare.people')}>
          {people.isSuccess && shown.length === 0 && (
            <p className="notice">{t('picker.noMatch')}</p>
          )}
          {shown.map((person) => (
            <SharePersonChoice
              key={person.id}
              person={person}
              isChosen={chosenIds.includes(person.id)}
              isLocked={!person.seesTask && !canOpenBoard}
              onChange={(isChosen) => toggle(person.id, isChosen)}
            />
          ))}
        </div>
        <label className="task-share__note">
          <span>{t('taskShare.note')}</span>
          <textarea
            className="input"
            rows={2}
            placeholder={t('taskShare.notePlaceholder')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {noteTooLong && (
          <p className="error-text" role="alert">
            {t('taskShare.noteTooLong', { max: TASK_SHARE_NOTE_MAX })}
          </p>
        )}
        {isAsking && (
          <p className="task-share__ask" role="alert">
            {t('taskShare.askFollowers', { count: unseen.length, names: namesOf(unseen) })}
          </p>
        )}
        {share.error && !needsFollowers(share.error) && (
          <p className="error-text" role="alert">
            {t('taskShare.failed', { message: share.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        {isAsking ? (
          <>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setIsAsking(false)}
            >
              {t('taskShare.back')}
            </button>
            <button
              type="button"
              className="button"
              disabled={share.isPending || noteTooLong}
              onClick={send}
            >
              {t('taskShare.confirmFollowers', { count: unseen.length })}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button button--ghost" onClick={onCancel}>
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className="button"
              disabled={chosen.length === 0 || noteTooLong || share.isPending}
              onClick={send}
            >
              {share.isPending ? t('taskShare.sending') : t('taskShare.send')}
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** The server's 409 for people who cannot see the task (it is answered by asking, not shown). */
function needsFollowers(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'needs_followers';
}

/** Who that 409 names (`details.userIds`). */
function refusedUserIds(error: unknown): string[] {
  const details = (error as { details?: { userIds?: unknown } } | null)?.details;
  return Array.isArray(details?.userIds)
    ? details.userIds.filter((id) => typeof id === 'string')
    : [];
}

/** One person: a checkbox with avatar and name, and "Não vê esta tarefa" when that is so. */
function SharePersonChoice({
  person,
  isChosen,
  isLocked,
  onChange,
}: {
  person: SharePersonResponse;
  isChosen: boolean;
  /** They cannot see the task and the reader cannot make them follow it. */
  isLocked: boolean;
  onChange: (isChosen: boolean) => void;
}) {
  const { t } = useTranslation();
  const hint = isLocked ? t('taskShare.cannotSeeLocked') : t('taskShare.cannotSee');
  return (
    <label
      className={`people-menu__item task-share__person${isLocked ? ' is-locked' : ''}`}
      title={person.seesTask ? person.name : hint}
    >
      <input
        type="checkbox"
        checked={isChosen}
        disabled={isLocked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <Avatar personId={person.id} name={person.name} />
      <span className="task-share__person-text">
        <span className="task-share__person-name">{person.name}</span>
        {!person.seesTask && (
          <span className="task-share__person-hint">{t('taskShare.cannotSee')}</span>
        )}
      </span>
    </label>
  );
}
