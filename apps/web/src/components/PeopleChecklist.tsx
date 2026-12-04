// The people of a board to tick, any number of them (plan Decision 1), kept in the order they
// were ticked. The new-task form shows it under its Alocados field, narrowed by what is typed in
// its search; bulk actions show it whole.
import { useQuery } from '@tanstack/react-query';
import { foldedForSearch } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { boardPeopleQuery, usersQuery } from '../queries.js';
import { assignablePeople, withAssignee, withoutAssignee } from '../task/assignees.js';
import { Avatar } from '../task/Avatar.js';
import { AssigneeCapacity } from '../capacity/AssigneeCapacity.js';

function nameMatches(name: string, search: string): boolean {
  return foldedForSearch(name).includes(foldedForSearch(search.trim()));
}

export function PeopleChecklist({
  label,
  boardId,
  assigneeIds,
  onChange,
  search = '',
  estimateMinutes,
}: {
  /** The group's name, said by screen readers ("Alocados"). */
  label: string;
  /** null: no board chosen, so nobody to offer but those already ticked. */
  boardId: string | null;
  assigneeIds: readonly string[];
  onChange: (assigneeIds: string[]) => void;
  /** Only people whose name has this, ignoring case and accents. */
  search?: string;
  estimateMinutes?: number | null;
}) {
  const { t } = useTranslation();
  const users = useQuery(usersQuery);
  const seeing = useQuery({ ...boardPeopleQuery(boardId ?? ''), enabled: boardId !== null });
  const offered = assignablePeople(
    users.data ?? [],
    seeing.data?.userIds ?? [],
    assigneeIds,
  ).filter((person) => nameMatches(person.name, search));

  const toggle = (userId: string, assign: boolean) => {
    const next = assign ? withAssignee(assigneeIds, userId) : withoutAssignee(assigneeIds, userId);
    onChange([...next]);
  };

  return (
    <fieldset className="people-checklist" aria-label={label}>
      {offered.length === 0 && (
        <p className="notice">
          {search.trim() === '' ? t('assignees.nobody') : t('newTask.assigneesNoMatch')}
        </p>
      )}
      {offered.map((person) => (
        <label key={person.id} className="people-menu__item">
          <input
            type="checkbox"
            checked={assigneeIds.includes(person.id)}
            onChange={(event) => toggle(person.id, event.target.checked)}
          />
          <Avatar personId={person.id} name={person.name} />
          {person.name}
          <AssigneeCapacity
            boardId={boardId}
            userId={person.id}
            estimateMinutes={estimateMinutes}
          />
        </label>
      ))}
    </fieldset>
  );
}
