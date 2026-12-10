// Who does a step of the chain once it is created (a person per step, owner 2026-12-03): in the
// new-task form a field with the person's avatar and name, or a dashed "Ninguém ainda", that opens
// the people who may be assigned on the board ("Ninguém ainda" first). One person per step; the
// form sends the pick with the task (`followupDetails[].plannedAssigneeId`). The list is fixed to
// the screen beside the field, like Alocados' (AssigneesField.tsx), so the column does not cut it.
// As every select (owner rule 2026-12-08), it has a search box on top (PeopleMenuSearch.tsx) and
// always opens below the field. Without Atribuir tarefas the person, or "Ninguém ainda", shows as
// text, with nothing to open.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usersQuery } from '../queries.js';
import { assignablePeople } from '../task/assignees.js';
import { Avatar } from '../task/Avatar.js';
import { useAssigning } from '../task/useAssigning.js';
import { usePopover } from '../task/usePopover.js';
import { PeopleMenuSearch, peopleMatching } from './PeopleMenuSearch.js';
import { useScreenPlacement } from './useScreenPlacement.js';

export function NewTaskStepPerson({
  boardId,
  typeName,
  personId,
  onPick,
}: {
  boardId: string;
  /** The step's type, for the field's and the list's names. */
  typeName: string;
  personId: string | null;
  onPick: (userId: string | null) => void;
}) {
  const { t } = useTranslation();
  const picker = usePopover();
  const listPlacement = useScreenPlacement<HTMLFieldSetElement>(picker.open, picker.button, {
    alignment: 'start',
    belowOnly: true,
  });
  const [search, setSearch] = useState('');
  const users = useQuery(usersQuery);
  const { mayAssign, assignableIds } = useAssigning(boardId);
  const offered = assignablePeople(
    users.data ?? [],
    assignableIds,
    personId === null ? [] : [personId],
  );
  const person = offered.find((each) => each.id === personId) ?? null;
  const listed = peopleMatching(offered, search);

  const pick = (userId: string | null) => {
    picker.setOpen(false);
    picker.button.current?.focus();
    if (userId !== personId) onPick(userId);
  };

  const value =
    person === null ? (
      t('newTask.flow.nobody')
    ) : (
      <>
        <Avatar personId={person.id} name={person.name} />
        <span className="flow-person__name">{person.name}</span>
      </>
    );
  if (!mayAssign) {
    return (
      <div className="flow-person flow-person--fixed" data-empty={person === null || undefined}>
        {value}
      </div>
    );
  }

  return (
    <div className="flow-person" ref={picker.root} onKeyDown={picker.onKeyDown}>
      <button
        type="button"
        ref={picker.button}
        className="flow-person__button"
        data-empty={person === null || undefined}
        aria-label={t('newTask.flow.pickPerson', {
          type: typeName,
          person: person?.name ?? t('newTask.flow.nobodyLower'),
        })}
        aria-expanded={picker.open}
        onClick={() => {
          setSearch('');
          picker.setOpen(!picker.open);
        }}
      >
        {value}
      </button>
      {picker.open && (
        <fieldset
          className="people-menu flow-person__menu"
          ref={listPlacement.list}
          style={listPlacement.placement}
        >
          <legend className="visually-hidden">
            {t('newTask.flow.choosePerson', { type: typeName })}
          </legend>
          <PeopleMenuSearch value={search} onChange={setSearch} />
          <label className="people-menu__item">
            <input type="radio" checked={personId === null} onChange={() => pick(null)} />
            {t('newTask.flow.nobody')}
          </label>
          {offered.length === 0 && <p className="notice">{t('newTask.flow.noPeople')}</p>}
          {offered.length > 0 && listed.length === 0 && (
            <p className="notice">{t('picker.noMatch')}</p>
          )}
          {listed.map((each) => (
            <label key={each.id} className="people-menu__item">
              <input type="radio" checked={personId === each.id} onChange={() => pick(each.id)} />
              <Avatar personId={each.id} name={each.name} />
              {each.name}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
