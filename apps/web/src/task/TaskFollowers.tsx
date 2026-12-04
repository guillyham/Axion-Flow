// Seguidores in the task's summary: compact avatars like Alocados, then the dashed +
// that opens a searchable checklist of the company's active people (followerChoices.ts), in the
// look of the people checklist. Ticking follows (POST /tasks/:number/followers), unticking stops
// (DELETE …/:userId). A tick shows at once and holds until the list read again after the answer
// has it; the list also reloads live with the task's follower events.
// Followers are not filtered by board access: a follower sees the task, never its board. Someone
// who cannot open the board may only take themself off, so their checklist lists only them.
//
// "Pode editar": a follower the task's owner lets edit the task shows a small pencil. The task's
// owner (its creator, its board's admins, company admins: `canGrantEdit` from the server) gets a
// "pode editar" switch beside each followed person in the picker (PATCH …/:userId).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type TaskFollower } from '../api.js';
import { Pencil } from '../components/icons.js';
import { followablePeopleQuery, keys, meQuery, taskFollowersQuery } from '../queries.js';
import { Avatar } from './Avatar.js';
import { followerChoices } from './followerChoices.js';
import { usePopover } from './usePopover.js';
import { Toggle } from '../components/Toggle.js';

export function TaskFollowers({
  taskNumber,
  canOpenBoard,
}: {
  taskNumber: number;
  /** False for someone who sees the task only as its follower: they may only leave. */
  canOpenBoard: boolean;
}) {
  const { t } = useTranslation();
  const popover = usePopover();
  const me = useQuery(meQuery);
  const { items, canGrantEdit, change, error, pendingIds } = useFollowers(taskNumber);
  const editRight = useEditRight(taskNumber);
  const onlyOne = items.length === 1 ? items[0]! : null;
  const onlyOneName = onlyOne?.userId === me.data?.id ? t('assignees.you') : onlyOne?.name;

  return (
    <div className="task-followers" ref={popover.root} onKeyDown={popover.onKeyDown}>
      {items.length > 0 && (
        <ul className="assignees__list task-followers__list" aria-label={t('taskFollowers.list')}>
          {items.map((follower) => (
            <li key={follower.userId} className="assignees__person" title={follower.name}>
              <Avatar personId={follower.userId} name={follower.name} />
              <span className="visually-hidden">{follower.name}</span>
            </li>
          ))}
        </ul>
      )}
      {onlyOne && (
        <span className="assignees__name" aria-hidden="true">
          {onlyOneName}
        </span>
      )}
      <button
        type="button"
        ref={popover.button}
        className="round-add"
        aria-label={t('taskFollowers.add')}
        title={t('taskFollowers.add')}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => popover.setOpen(!popover.open)}
      >
        +
      </button>
      {popover.open && (
        <FollowerChecklist
          followers={items}
          onlyPersonId={canOpenBoard ? null : (me.data?.id ?? '')}
          onChange={(person, follow) => change({ person, follow })}
          canGrantEdit={canGrantEdit}
          editRight={editRight}
          pendingIds={pendingIds}
        />
      )}
      {error && (
        <p className="error-text" role="alert">
          {t('taskFollowers.saveFailed', { message: error.message })}
        </p>
      )}
      {editRight.error && (
        <p className="error-text" role="alert">
          {t('taskFollowers.editRightFailed', { message: editRight.error.message })}
        </p>
      )}
    </div>
  );
}

/** The owner's "pode editar" tick beside a followed person in the picker. */
function EditRightBox({
  follower,
  isChecked,
  onChange,
  disabled,
}: {
  follower: TaskFollower;
  isChecked: boolean;
  onChange: (canEdit: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Toggle
      className="task-followers__edit-right"
      ariaLabel={t('taskFollowers.canEditOf', { name: follower.name })}
      checked={isChecked}
      disabled={disabled}
      onChange={onChange}
    >
      {t('taskFollowers.canEdit')}
    </Toggle>
  );
}

/** What everyone else sees of "pode editar": a small pencil, named for screen readers. */
function EditRightBadge({ name }: { name: string }) {
  const { t } = useTranslation();
  const label = t('taskFollowers.canEditOf', { name });
  return (
    <span className="task-followers__edit-badge" role="img" aria-label={label} title={label}>
      <Pencil size={11} />
    </span>
  );
}

/** The popover: a search box over the people, each a checkbox with avatar and name. */
function FollowerChecklist({
  followers,
  onlyPersonId,
  onChange,
  canGrantEdit,
  editRight,
  pendingIds,
}: {
  followers: readonly TaskFollower[];
  /** When set, only this person is listed (someone who may only take themself off). */
  onlyPersonId: string | null;
  onChange: (person: { id: string; name: string }, follow: boolean) => void;
  canGrantEdit: boolean;
  editRight: ReturnType<typeof useEditRight>;
  pendingIds: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const people = useQuery(followablePeopleQuery);
  const offered = (people.data ?? []).filter(
    (person) => onlyPersonId === null || person.id === onlyPersonId,
  );
  const shownFollowers = followers.filter(
    (follower) => onlyPersonId === null || follower.userId === onlyPersonId,
  );
  const choices = followerChoices(offered, shownFollowers, search);

  return (
    <div
      className="people-menu task-followers__menu"
      role="dialog"
      aria-label={t('taskFollowers.title')}
    >
      <input
        type="text"
        className="input task-followers__search"
        aria-label={t('taskFollowers.search')}
        placeholder={t('picker.search')}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {people.isSuccess && choices.length === 0 && <p className="notice">{t('picker.noMatch')}</p>}
      {choices.map((person) => {
        const follower = followers.find((item) => item.userId === person.id);
        return (
          <div key={person.id} className="task-followers__choice">
            <label className="people-menu__item task-followers__choice-person">
              <input
                type="checkbox"
                checked={person.isFollowing}
                onChange={(event) => onChange(person, event.target.checked)}
              />
              <Avatar personId={person.id} name={person.name} />
              <span className="task-followers__choice-name" title={person.name}>
                {person.name}
              </span>
            </label>
            {follower &&
              person.isFollowing &&
              (canGrantEdit ? (
                <EditRightBox
                  follower={follower}
                  isChecked={editRight.shown(follower)}
                  disabled={pendingIds.has(person.id)}
                  onChange={(canEdit) => editRight.change(person.id, canEdit)}
                />
              ) : (
                follower.canEdit && <EditRightBadge name={person.name} />
              ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * "Pode editar" ticks: each shows at once and holds until the followers are read again after the
 * answer, like the follow ticks below. The task itself reloads live (`task.follower_edit_*`), so
 * the follower's own screen gains or loses its edit controls.
 */
function useEditRight(taskNumber: number) {
  const queryClient = useQueryClient();
  const [waiting, setWaiting] = useState<ReadonlyMap<string, boolean>>(new Map());

  const save = useMutation({
    mutationFn: ({ userId, canEdit }: { userId: string; canEdit: boolean }) =>
      api.setTaskFollowerEdit(taskNumber, userId, canEdit),
    onSettled: async (_result, _error, { userId }) => {
      await queryClient.invalidateQueries({ queryKey: keys.taskFollowers(taskNumber) });
      setWaiting((current) => {
        const next = new Map(current);
        next.delete(userId);
        return next;
      });
    },
  });

  const change = (userId: string, canEdit: boolean) => {
    setWaiting((current) => new Map(current).set(userId, canEdit));
    save.mutate({ userId, canEdit });
  };
  const shown = (follower: TaskFollower) => waiting.get(follower.userId) ?? follower.canEdit;
  return { shown, change, error: save.error };
}

type FollowerChange = { person: { id: string; name: string }; follow: boolean };

/**
 * The task's followers as the screen shows them: what the server said, with the changes still on
 * their way laid over it. Each change stays until the followers are read again after its answer,
 * so neither a reload started earlier nor the controlled checkbox can flip a tick back.
 */
function useFollowers(taskNumber: number) {
  const queryClient = useQueryClient();
  const followers = useQuery(taskFollowersQuery(taskNumber));
  const [waiting, setWaiting] = useState<ReadonlyMap<string, FollowerChange>>(new Map());

  const forget = (personId: string) =>
    setWaiting((current) => {
      const next = new Map(current);
      next.delete(personId);
      return next;
    });

  const save = useMutation({
    mutationFn: async ({ person, follow }: FollowerChange) => {
      if (follow) await api.addTaskFollower(taskNumber, person.id);
      else await api.removeTaskFollower(taskNumber, person.id);
    },
    onSettled: async (_result, _error, { person }) => {
      await queryClient.invalidateQueries({ queryKey: keys.taskFollowers(taskNumber) });
      forget(person.id);
    },
  });

  const change = (followerChange: FollowerChange) => {
    setWaiting((current) => new Map(current).set(followerChange.person.id, followerChange));
    save.mutate(followerChange);
  };

  let items: readonly TaskFollower[] = followers.data?.items ?? [];
  for (const waitingChange of waiting.values()) items = withChange(items, waitingChange);
  const canGrantEdit = followers.data?.canGrantEdit ?? false;
  return { items, canGrantEdit, change, error: save.error, pendingIds: new Set(waiting.keys()) };
}

/** The followers with one person added or taken off. */
function withChange(followers: readonly TaskFollower[], { person, follow }: FollowerChange) {
  const others = followers.filter((follower) => follower.userId !== person.id);
  if (!follow) return others;
  const followedAt = new Date().toISOString();
  return [...others, { userId: person.id, name: person.name, followedAt, canEdit: false }];
}
