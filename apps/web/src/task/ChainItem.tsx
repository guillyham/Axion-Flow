// The pieces every row of Tarefas encadeadas is made of (task.dc.html): a dot on a rail joined to
// the next by a line (grey when delivered, green and ringed for this task, dashed for one still to
// be created), the task's name, a sub line, and its controls on the right.
import type { ChainTaskResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar.js';

export type ItemState = 'current' | 'done' | 'open' | 'pending';

export function itemState(chainTask: ChainTaskResponse, currentNumber: number): ItemState {
  if (chainTask.number === currentNumber) return 'current';
  return chainTask.isDone ? 'done' : 'open';
}

/** One task of the chain: its dot and the line down to the next, its name, a sub line, controls. */
export function ChainItem({
  state,
  head,
  sub,
  action,
}: {
  state: ItemState;
  head: ReactNode;
  sub: string;
  action?: ReactNode;
}) {
  return (
    <li className="chain__item" data-state={state}>
      <span className="chain__rail" aria-hidden="true">
        <span className="chain__mark" />
        <span className="chain__line" />
      </span>
      <div className="chain__body">
        <span className="chain__head">{head}</span>
        <span className="chain__sub">{sub}</span>
      </div>
      {action && <div className="chain__actions">{action}</div>}
    </li>
  );
}

/** "#n Title" (a link to its tab when `link`), or "#n Type esta tarefa" for the task on screen. */
export function TaskName({
  number,
  name,
  link = false,
  isCurrent = false,
}: {
  number: number;
  name: string;
  link?: boolean;
  isCurrent?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <span className="chain__number">#{number}</span>{' '}
      {link ? (
        <Link to="/tasks/$number" params={{ number: String(number) }} className="chain__link">
          {name}
        </Link>
      ) : (
        <span className={isCurrent ? 'chain__title chain__title--current' : 'chain__title'}>
          {name}
        </span>
      )}
      {isCurrent && <span className="chain__this"> {t('chain.thisTask')}</span>}
    </>
  );
}

/** A created step's real assignees, as avatars; nothing when nobody is assigned. */
export function ChainAssignees({ task, typeName }: { task: ChainTaskResponse; typeName: string }) {
  const { t } = useTranslation();
  if (task.assignees.length === 0) return null;
  return (
    <ul className="chain__assignees" aria-label={t('chain.assignees', { type: typeName })}>
      {task.assignees.map((person) => (
        <li key={person.id} title={person.name}>
          <Avatar personId={person.id} name={person.name} />
          <span className="visually-hidden">{person.name}</span>
        </li>
      ))}
    </ul>
  );
}
