// Alocados in the new-task form's first step: a field that shows who the task goes to ("Ninguém
// ainda" when nobody) and opens the board's people to tick, with a search on top. Any number of
// people (plan Decision 1), kept in the order they were ticked. The list is fixed to the screen
// beside the field (useScreenPlacement): the Fluxo column clipped it and squeezed the names
// (owner, 2026-12-04). Without Atribuir tarefas, who it goes to shows as text, with nothing to
// open, as in the task's own Alocados (AssigneesPicker.tsx).
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { meQuery, usersQuery } from '../queries.js';
import { Avatar } from '../task/Avatar.js';
import { useAssignReach } from '../task/useAssigning.js';
import { usePopover } from '../task/usePopover.js';
import { ChevronDown } from './icons.js';
import { useScreenPlacement } from './useScreenPlacement.js';
import { PeopleChecklist } from './PeopleChecklist.js';

export function AssigneesField({
  labelId,
  boardId,
  assigneeIds,
  onChange,
  estimateMinutes,
}: {
  /** The row's label ("Alocados"), which names the field. */
  labelId: string;
  boardId: string | null;
  assigneeIds: readonly string[];
  onChange: (assigneeIds: string[]) => void;
  estimateMinutes?: number | null;
}) {
  const { t } = useTranslation();
  const popover = usePopover();
  const listPlacement = useScreenPlacement(popover.open, popover.button, {
    alignment: 'start',
    belowOnly: true,
  });
  const valueId = useId();
  const [search, setSearch] = useState('');
  const me = useQuery(meQuery);
  const users = useQuery(usersQuery);
  const mayAssign = useAssignReach() !== 'none';

  const nameOf = (id: string) => {
    if (id === me.data?.id) return t('assignees.you');
    return users.data?.find((person) => person.id === id)?.name ?? '';
  };
  const chosen = assigneeIds.map((id) => ({ id, name: nameOf(id) }));

  const toggleOpen = () => {
    setSearch('');
    popover.setOpen(!popover.open);
  };

  const value = (
    <span className="assignees-field__value" id={valueId}>
      {chosen.length === 0 && (
        <span className="assignees-field__placeholder">{t('newTask.assigneesPlaceholder')}</span>
      )}
      {chosen.map((person) => (
        <span key={person.id} className="assignees-field__person">
          <Avatar personId={person.id} name={person.name} />
          {person.name}
        </span>
      ))}
    </span>
  );
  if (!mayAssign) return <div className="assignees-field">{value}</div>;

  return (
    <div className="assignees-field" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className="input assignees-field__button"
        aria-labelledby={`${labelId} ${valueId}`}
        aria-expanded={popover.open}
        onClick={toggleOpen}
      >
        {value}
        <ChevronDown />
      </button>
      {popover.open && (
        <div
          className="assignees-field__popover"
          ref={listPlacement.list}
          style={listPlacement.placement}
        >
          <input
            type="search"
            className="input assignees-field__search"
            aria-label={t('newTask.assigneesSearch')}
            placeholder={t('newTask.assigneesSearch')}
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            // Enter here must not save the form around it.
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
          <PeopleChecklist
            label={t('newTask.assignees')}
            boardId={boardId}
            assigneeIds={assigneeIds}
            onChange={onChange}
            search={search}
            estimateMinutes={estimateMinutes}
          />
        </div>
      )}
    </div>
  );
}
