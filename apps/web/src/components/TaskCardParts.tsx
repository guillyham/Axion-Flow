// The small pieces of a card and a Backlog row (board.dc.html): the selection checkbox, the
// keyboard drag handle, the title link, the assignees' avatars, "Abrir em janela", the urgent
// flag button and the type chip. TaskCard.tsx puts them in place.
import type { TaskCardResponse, TaskTypeResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { personColour } from '../board/personColour.js';
import type { TaskHandle } from '../board/useSortableTask.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { initials } from './AppShell.js';
import { useCutTitleHint } from './CutTitleHint.js';
import { PersonPhoto } from './PersonPhoto.js';
import { usePhotoUrls } from './usePhotoUrl.js';
import { useOpenInWindowOnce } from '../task/taskOpening.js';
import { Flag, Grip, OpenWindow } from './icons.js';

/** The avatars a card shows before "+N". */
const MAX_AVATARS = 3;

/**
 * The checkbox that selects the task for the selection bar (spec §27). Shown when the pointer is
 * over the card, while it has focus, and always while any card is selected (CSS).
 */
export function SelectBox({
  task,
  selected,
  onToggle,
}: {
  task: TaskCardResponse;
  selected: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <input
      type="checkbox"
      className="card-checkbox"
      aria-label={t('selection.select', { number: task.number })}
      checked={selected}
      onChange={onToggle}
    />
  );
}

/**
 * The keyboard's way to pick the card up; the pointer grabs the card anywhere. It is not in the
 * prototype, so it only shows while it has keyboard focus.
 */
export function DragHandle({ handle }: { handle: TaskHandle }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="drag-handle" title={t('drag.handleTitle')} {...handle}>
      <Grip />
    </button>
  );
}

/**
 * The title opens the task in a tab, going there or staying on the board as the person chose
 * (task/taskNavigation.ts): a real link, so middle-click and copy-link work. Cut to the card's or
 * row's lines, it shows its whole text on hover (CutTitleHint.tsx); the heading around it clips.
 */
export function TaskLink({ task }: { task: TaskCardResponse }) {
  const titleHint = useCutTitleHint<HTMLAnchorElement>(task.title, (link) => link.parentElement);
  return (
    <>
      <Link
        ref={titleHint.anchor}
        to="/tasks/$number"
        params={{ number: String(task.number) }}
        className="task-link"
        // The browser's own link dragging would steal the pointer from the card's drag.
        draggable={false}
        {...titleHint.hoverProps}
      >
        {task.title}
      </Link>
      {titleHint.hint}
    </>
  );
}

/**
 * The assignees as round avatars with their photo or initials, each in the person's colour, overlapping;
 * past three, "+N". The names are read out and shown on hover.
 */
export function AssigneeAvatars({ task, size }: { task: TaskCardResponse; size: 'card' | 'row' }) {
  const { t } = useTranslation();
  const photoUrls = usePhotoUrls();
  if (task.assignees.length === 0) return null;
  const shown = task.assignees.slice(0, MAX_AVATARS);
  const hidden = task.assignees.slice(MAX_AVATARS);
  return (
    <ul className={`avatars avatars--${size}`} aria-label={t('assignees.title')}>
      {shown.map((person) => (
        <li
          key={person.id}
          className="avatars__person avatars__person--coloured"
          style={{ background: personColour(person.id) }}
          title={person.name}
        >
          <span className="avatar__face" aria-hidden="true">
            <PersonPhoto url={photoUrls.get(person.id) ?? null} fallback={initials(person.name)} />
          </span>
          <span className="visually-hidden">{person.name}</span>
        </li>
      ))}
      {hidden.length > 0 && (
        <li className="avatars__person avatars__more" title={hidden.map((p) => p.name).join(', ')}>
          <span aria-hidden="true">+{hidden.length}</span>
          <span className="visually-hidden">{hidden.map((p) => p.name).join(', ')}</span>
        </li>
      )}
    </ul>
  );
}

/**
 * Opens the task window: the board stays, with `?task=<number>` added to its URL. A task open
 * already goes to its tab or mini window instead (task/openTaskPlaces.ts).
 */
export function OpenInWindow({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const openOnce = useOpenInWindowOnce();
  return (
    <button
      type="button"
      className="card-action"
      aria-label={t('task.openInWindow', { number: task.number })}
      title={t('taskWindow.open')}
      onClick={() =>
        openOnce(task.number, () => {
          void navigate({
            to: '/boards/$boardId',
            params: { boardId: task.boardId },
            search: { task: task.number },
          });
        })
      }
    >
      <OpenWindow />
    </button>
  );
}

/**
 * The card's flag: shows whether the task is urgent and switches it (board.dc.html). Absent for
 * someone who may not edit this task; the mark beside its number still says it is urgent.
 */
export function UrgentToggle({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api.updateTask(task.number, { isUrgent: !task.isUrgent }),
    // The answer is the task, and the cards reload below: the echo need not ask for either.
    onSuccess: (updated) => {
      queryClient.setQueryData(keys.task(updated.number), updated);
      ownWrites.rememberTaskSaved({ number: updated.number, boardId: task.boardId });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.boardTasks(task.boardId) }),
  });
  if (!task.canEdit) return null;
  const label = task.isUrgent
    ? t('task.unmarkUrgent', { number: task.number })
    : t('task.markUrgent', { number: task.number });
  return (
    <button
      type="button"
      className="card-action card-action--flag"
      aria-label={label}
      title={label}
      aria-pressed={task.isUrgent}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate()}
    >
      <Flag filled={task.isUrgent} />
    </button>
  );
}

/**
 * The task type as a tinted chip in the type's colour (the neutral chip when it has none). It
 * shows the type's short name (Configurações › Tipos) when it has one, so a long name such as
 * "Testar funcionalidade - comercial" is not cut off; the full name is in its title.
 */
export function TypeChip({ type }: { type: TaskTypeResponse }) {
  const { t } = useTranslation();
  const style = typeColourStyle(type.color);
  const fullName = t('task.typeOf', { name: type.name });
  return (
    <span
      className={type.color ? 'type-chip type-chip--coloured' : 'type-chip'}
      style={style}
      title={fullName}
    >
      <span aria-hidden="true">{type.shortName ?? type.name}</span>
      <span className="visually-hidden">{fullName}</span>
    </span>
  );
}

/**
 * A task type's colour as CSS sees it (`--type-color`), for its chip and for anything that must
 * match the chip, such as the type's share of the sprint's Capacidade bar. None for no colour.
 */
export function typeColourStyle(color: string | null): CSSProperties | undefined {
  return color ? ({ '--type-color': color } as CSSProperties) : undefined;
}

/** The left stripe's colour: the type's, or the board's default stripe. */
export function stripeStyle(type: TaskTypeResponse | null): CSSProperties | undefined {
  return type?.color ? ({ '--stripe': type.color } as CSSProperties) : undefined;
}
