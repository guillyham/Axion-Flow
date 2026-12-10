// The task's actions menu (⋯), one list on a board card and in the task screen (owner, 2026-12-09;
// plan W2, spec §26): Abrir em janela, Criar a partir desta, Copiar link, Compartilhar tarefa,
// Apagar. There is no Clonar and no Entregar tarefa: the task screen has its Entregar button, and
// a card is delivered by moving it. Abrir em janela opens over the task's board, so someone who
// sees the task only as a follower does not get it; the rest needs no board. Compartilhar tarefa
// opens the share dialog (task/ShareTaskDialog.tsx); guests get none. Each dialog it opens is its
// own component; a task made by Criar a partir desta opens in its window over its board, so the
// person sees what was made.
import type { TaskCardResponse, TaskWriteResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCan } from '../permissions/can.js';
import { meQuery } from '../queries.js';
import { ShareTaskDialog } from '../task/ShareTaskDialog.js';
import { copyTaskLink } from '../task/taskLink.js';
import { useOpenInWindowOnce } from '../task/taskOpening.js';
import { DeleteTaskDialog } from './DeleteTaskDialog.js';
import { More } from './icons.js';
import { NewTaskDialog } from './NewTaskDialog.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

type OpenDialog = 'createFrom' | 'share' | 'delete' | null;

export function CardMenu({
  task,
  canChangeTask = true,
  onDeleted,
}: {
  task: TaskCardResponse;
  /** False: Apagar is left out (someone who may not edit the task). */
  canChangeTask?: boolean;
  /** After Apagar; a card needs nothing (it leaves the board), the task screen leaves. */
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const label = t('taskMenu.label', { number: task.number });
  // Criar a partir desta makes a task; Apagar deletes one (spec §23 switches).
  const mayCreateTasks = useCan('tasks.create');
  const mayDeleteTasks = useCan('tasks.delete');
  const offersWindow = task.canOpenBoard;
  // Guests see no other people, so there is nobody to offer them.
  const me = useQuery(meQuery);
  const mayShare = me.data !== undefined && me.data.role !== 'guest';

  // A task open already goes to its tab or mini window instead (openTaskPlaces.ts).
  const openOnce = useOpenInWindowOnce();
  const openWindow = (number: number, boardId: string) =>
    openOnce(number, () => {
      void navigate({ to: '/boards/$boardId', params: { boardId }, search: { task: number } });
    });
  const showMade = (made: TaskWriteResponse) => {
    setDialog(null);
    openWindow(made.number, made.boardId);
  };
  const { choose } = menu;

  return (
    <>
      <div className="card-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
        <button
          type="button"
          ref={menu.button}
          className="card-menu__button"
          aria-label={label}
          title={t('taskMenu.title')}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          aria-controls={menu.open ? menu.menuId : undefined}
          onClick={menu.toggle}
        >
          <More />
        </button>
        {menu.open && (
          <div
            className="menu card-menu__list"
            role="menu"
            id={menu.menuId}
            aria-label={label}
            ref={menu.list}
            style={menu.placement}
            onKeyDown={moveFocusWithArrows}
          >
            {/* Focus starts on the first item shown. */}
            {offersWindow && (
              <MenuItem
                autoFocus
                onSelect={() => choose(() => openWindow(task.number, task.boardId))}
              >
                {t('taskWindow.open')}
              </MenuItem>
            )}
            {mayCreateTasks && (
              <MenuItem
                autoFocus={!offersWindow}
                onSelect={() => choose(() => setDialog('createFrom'))}
              >
                {t('taskMenu.createFrom')}
              </MenuItem>
            )}
            <MenuItem
              autoFocus={!offersWindow && !mayCreateTasks}
              onSelect={() => choose(() => void copyTaskLink(task.number))}
            >
              {t('taskMenu.copyLink')}
            </MenuItem>
            {mayShare && (
              <MenuItem onSelect={() => choose(() => setDialog('share'))}>
                {t('taskMenu.share')}
              </MenuItem>
            )}
            {canChangeTask && mayDeleteTasks && (
              <MenuItem danger onSelect={() => choose(() => setDialog('delete'))}>
                {t('taskMenu.delete')}
              </MenuItem>
            )}
          </div>
        )}
      </div>
      {dialog === 'createFrom' && (
        <NewTaskDialog
          prefillFrom={task.number}
          onClose={() => setDialog(null)}
          onCreated={showMade}
        />
      )}
      {dialog === 'share' && (
        <ShareTaskDialog
          taskNumber={task.number}
          canOpenBoard={task.canOpenBoard}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'delete' && (
        <DeleteTaskDialog
          task={task}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            onDeleted?.();
          }}
        />
      )}
    </>
  );
}
