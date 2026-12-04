// Seguidor in the new-task form's chips: a chip that opens a searchable checklist of the company's
// active people (followerChoices.ts, as Seguidores on the task screen: a follower sees the task
// without its board, so anyone may be one). The people ticked follow the task once it exists
// (useSaveNewTask); until then the chip shows their names.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { followablePeopleQuery } from '../queries.js';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';
import { Avatar } from '../task/Avatar.js';
import { followerChoices } from '../task/followerChoices.js';
import { usePopover } from '../task/usePopover.js';
import { EyeIcon } from './icons.js';

export function NewTaskFollowers({
  followerIds,
  onChange,
}: {
  followerIds: readonly string[];
  onChange: (followerIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const popover = usePopover();
  const [search, setSearch] = useState('');
  const people = useQuery({
    ...followablePeopleQuery,
    enabled: popover.open || followerIds.length > 0,
  });
  const nameOf = (id: string) => people.data?.find((person) => person.id === id)?.name ?? '';
  const chosen = followerIds.map((id) => ({ userId: id, name: nameOf(id) }));
  const choices = followerChoices(people.data ?? [], chosen, search);
  const names = chosen.map((person) => person.name).join(', ');

  const toggle = (userId: string, isFollowing: boolean) =>
    onChange(isFollowing ? [...followerIds, userId] : followerIds.filter((id) => id !== userId));

  return (
    <div className="new-task-followers" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className="new-task-chip new-task-chip--add"
        data-chosen={chosen.length > 0 || undefined}
        aria-label={
          chosen.length === 0 ? t('newTask.followers') : `${t('newTask.followersLabel')}: ${names}`
        }
        aria-expanded={popover.open}
        onClick={() => {
          setSearch('');
          popover.setOpen(!popover.open);
        }}
      >
        <EyeIcon />
        {chosen.length === 0 ? t('newTask.followers') : names}
      </button>
      {popover.open && (
        <div className="new-task-followers__popover">
          <input
            type="search"
            className="input"
            aria-label={t('newTask.followersSearch')}
            placeholder={t('newTask.followersSearch')}
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            // Enter here must not create the task around it.
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !matchesAppShortcut(event, 'saveTask'))
                event.preventDefault();
            }}
          />
          <fieldset className="people-checklist" aria-label={t('newTask.followersLabel')}>
            {choices.length === 0 && <p className="notice">{t('newTask.followersNoMatch')}</p>}
            {choices.map((person) => (
              <label key={person.id} className="people-menu__item">
                <input
                  type="checkbox"
                  checked={person.isFollowing}
                  onChange={(event) => toggle(person.id, event.target.checked)}
                />
                <Avatar personId={person.id} name={person.name} />
                {person.name}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}
