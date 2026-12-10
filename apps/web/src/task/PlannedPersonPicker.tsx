// Who will do a step of Tarefas encadeadas before its task exists (owner, 2026-12-03): an avatar
// button with the person's initials, or a dashed + while nobody is picked, opening the list of
// people who may be assigned where the task will be created ("Ninguém ainda" first). One person per
// step; picking saves at once. The same control serves a step a board rule creates and a step of
// the board's own chain; the caller says who is offered and what saving does. As in the Alocados
// picker, each person shows their free hours on the board the step goes to, when it is a sprint,
// less the step's own hours (Pessoa | Disponível; AssigneeCapacity). The person already picked has
// the step in their load (person-load.ts), so it is not charged to them twice.
//
// The server refuses a change to whom Atribuir tarefas does not reach, taking them off included
// (useAssigning.ts): then the person shows as text, with nothing to open.
//
// As every select (owner rule 2026-12-08), the list has a search box on top (PeopleMenuSearch.tsx)
// and always opens below the button (useFixedMenu belowOnly).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssigneeCapacity } from '../capacity/AssigneeCapacity.js';
import { PeopleMenuSearch, peopleMatching } from '../components/PeopleMenuSearch.js';
import { useFixedMenu } from '../components/PopoverMenu.js';
import { Avatar } from './Avatar.js';
import { useAssignReach } from './useAssigning.js';

export type PlannedPerson = { id: string; name: string };

export function PlannedPersonPicker({
  typeName,
  person,
  offered,
  isSaving,
  onPick,
  boardId,
  estimateMinutes,
}: {
  /** The step's type, for the button's and the list's names. */
  typeName: string;
  person: PlannedPerson | null;
  /** Who may be picked; the person already picked stays listed so they can be taken off. */
  offered: readonly PlannedPerson[];
  isSaving: boolean;
  onPick: (userId: string | null) => void;
  /** The board the step's task will be created on, for each person's free hours there. */
  boardId: string | null;
  /** The step's hours, which each person's free hours are compared with. */
  estimateMinutes: number | null;
}) {
  const { t } = useTranslation();
  // Fixed to the screen beside the button and kept inside the window: the task's details column
  // is narrow and clips what overflows it, and the main column would cover it.
  const picker = useFixedMenu({ belowOnly: true });
  const [search, setSearch] = useState('');
  const assignReach = useAssignReach();
  const isPersonOffered = person === null || offered.some((each) => each.id === person.id);
  if (assignReach === 'none' || (assignReach === 'limited' && !isPersonOffered))
    return <PlannedPersonText person={person} />;
  const everyone = isPersonOffered ? offered : [person, ...offered];
  const listed = peopleMatching(everyone, search);
  const toggle = () => {
    setSearch('');
    picker.setOpen(!picker.open);
  };
  const pick = (userId: string | null) => {
    picker.setOpen(false);
    if (userId !== (person?.id ?? null)) onPick(userId);
  };

  return (
    <div className="chain__person" ref={picker.root} onKeyDown={picker.onKeyDown}>
      <button
        type="button"
        ref={picker.button}
        className={person === null ? 'round-add chain__person-button' : 'chain__person-button'}
        aria-label={t('chain.pickPerson', {
          type: typeName,
          person: person?.name ?? t('chain.nobodyYet'),
        })}
        title={person?.name ?? t('chain.nobodyYet')}
        aria-expanded={picker.open}
        disabled={isSaving}
        onClick={toggle}
      >
        {person === null ? '+' : <Avatar personId={person.id} name={person.name} />}
      </button>
      {picker.open && (
        <div className="people-menu chain__people" ref={picker.list} style={picker.placement}>
          <PeopleMenuSearch value={search} onChange={setSearch} />
          <fieldset className="chain__people-list">
            <legend className="visually-hidden">
              {t('chain.choosePerson', { type: typeName })}
            </legend>
            <div className="chain__people-head" aria-hidden="true">
              <span>{t('chain.person')}</span>
              <span>{t('chain.available')}</span>
            </div>
            <label className="people-menu__item">
              <input type="radio" checked={person === null} onChange={() => pick(null)} />
              {t('chain.nobodyOption')}
            </label>
            {everyone.length === 0 && <p className="notice">{t('chain.noPeople')}</p>}
            {everyone.length > 0 && listed.length === 0 && (
              <p className="notice">{t('picker.noMatch')}</p>
            )}
            {listed.map((each) => (
              <label key={each.id} className="people-menu__item">
                <input
                  type="radio"
                  checked={person?.id === each.id}
                  onChange={() => pick(each.id)}
                />
                <Avatar personId={each.id} name={each.name} />
                <span className="chain__people-name">{each.name}</span>
                <AssigneeCapacity
                  boardId={boardId}
                  userId={each.id}
                  estimateMinutes={estimateMinutes}
                  alreadyAssigned={person?.id === each.id}
                />
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}

/** The person as locked text: their avatar, or nothing when nobody was picked. */
export function PlannedPersonText({ person }: { person: PlannedPerson | null }) {
  if (person === null) return null;
  return (
    <span className="chain__person" title={person.name}>
      <Avatar personId={person.id} name={person.name} />
    </span>
  );
}
