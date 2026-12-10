// Alocados: the people the task is assigned to, any number of them (plan Decision 1), in the
// order they were assigned, as avatars with a dashed + after them (task.dc.html). One person also
// shows their name ("Você" for oneself), as the prototype's Responsável does. The + lists the
// people the person may assign there to tick or untick; every change saves the whole list at once.
// Someone already assigned whom they may not take off (the server says so with each of them,
// `canUnassign`) stays listed, ticked and fixed. Without `canChange`
// (someone who may not edit the task, or cannot open its board) or Atribuir tarefas there is no +.
// As every select (owner rule 2026-12-08), the list has a search box on top (PeopleMenuSearch.tsx);
// it hangs under the + (task.css), so it always opens downwards.
import type { TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar.js';
import { meQuery, usersQuery } from '../queries.js';
import { assignablePeople, withAssignee, withoutAssignee } from './assignees.js';
import { PeopleMenuSearch, peopleMatching } from '../components/PeopleMenuSearch.js';
import { useAssigning } from './useAssigning.js';
import { usePopover } from './usePopover.js';
import { AssigneeCapacity } from '../capacity/AssigneeCapacity.js';

export function AssigneesPicker({
  task,
  canChange,
  onChange,
}: {
  task: TaskResponse;
  canChange: boolean;
  onChange: (assigneeIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const picker = usePopover();
  const users = useQuery(usersQuery);
  const me = useQuery(meQuery);
  const assignedIds = task.assignees.map((person) => person.id);
  const { mayAssign, assignableIds } = useAssigning(task.canOpenBoard ? task.boardId : null);
  const isFixed = (userId: string) =>
    task.assignees.some((person) => person.id === userId && !person.canUnassign);
  const mayPick = canChange && mayAssign;
  const offered = assignablePeople(users.data ?? [], assignableIds, assignedIds);
  const [search, setSearch] = useState('');
  const listed = peopleMatching(offered, search);

  // The list as just ticked here, until the task's own list changes. The task's new list reaches
  // this component a moment after the click, and React puts a controlled checkbox back to its
  // old state at the end of the click, so without this the box would flicker or miss the click.
  const listKey = assignedIds.join(',');
  const [ticked, setTicked] = useState<readonly string[] | null>(null);
  const [tickedOn, setTickedOn] = useState(listKey);
  if (tickedOn !== listKey) {
    // The task changed (the click arrived, or someone else's change): show the task again.
    setTickedOn(listKey);
    setTicked(null);
  }
  const shownIds = ticked ?? assignedIds;

  const toggle = (userId: string, assign: boolean) => {
    const next = assign ? withAssignee(shownIds, userId) : withoutAssignee(shownIds, userId);
    setTicked(next);
    onChange([...next]);
  };

  const onlyOne = task.assignees.length === 1 ? task.assignees[0]! : null;
  const onlyOneName = onlyOne?.id === me.data?.id ? t('assignees.you') : onlyOne?.name;

  return (
    <div className="assignees" ref={picker.root} onKeyDown={picker.onKeyDown}>
      {task.assignees.length === 0 && (
        <span className="assignees__empty">{t('assignees.none')}</span>
      )}
      {task.assignees.length > 0 && (
        <ul className="assignees__list" aria-label={t('assignees.title')}>
          {task.assignees.map((person) => (
            <li key={person.id} className="assignees__person" title={person.name}>
              <Avatar personId={person.id} name={person.name} />
              <span className="visually-hidden">{person.name}</span>
            </li>
          ))}
        </ul>
      )}
      {onlyOne && (
        <span className="assignees__name" aria-hidden="true">
          {onlyOneName}
        </span>
      )}
      {mayPick && (
        <button
          type="button"
          ref={picker.button}
          className="round-add"
          aria-label={t('assignees.add')}
          title={t('assignees.add')}
          aria-expanded={picker.open}
          onClick={() => {
            setSearch('');
            picker.setOpen(!picker.open);
          }}
        >
          +
        </button>
      )}
      {mayPick && picker.open && (
        <fieldset className="people-menu">
          <legend className="visually-hidden">{t('assignees.choose')}</legend>
          <PeopleMenuSearch value={search} onChange={setSearch} />
          {offered.length === 0 && <p className="notice">{t('assignees.nobody')}</p>}
          {offered.length > 0 && listed.length === 0 && (
            <p className="notice">{t('picker.noMatch')}</p>
          )}
          {listed.map((person) => (
            <label
              key={person.id}
              className="people-menu__item"
              title={isFixed(person.id) ? t('assignees.cannotUnassign') : undefined}
            >
              <input
                type="checkbox"
                checked={shownIds.includes(person.id)}
                disabled={isFixed(person.id)}
                onChange={(event) => toggle(person.id, event.target.checked)}
              />
              <Avatar personId={person.id} name={person.name} />
              {person.name}
              {isFixed(person.id) && (
                <span className="visually-hidden">{t('assignees.cannotUnassign')}</span>
              )}
              <AssigneeCapacity
                boardId={task.boardId}
                userId={person.id}
                estimateMinutes={task.estimateMinutes}
                alreadyAssigned={assignedIds.includes(person.id)}
              />
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
