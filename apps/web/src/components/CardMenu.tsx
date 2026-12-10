// The task's actions menu (⋯), the same on a card and in the task screen (plan W2; spec §26):
// Abrir em janela, Clonar, Criar a partir desta, Compartilhar tarefa, Entregar tarefa, Apagar.
// Compartilhar tarefa (owner decision 2026-12-09) opens the share dialog; guests get no item. Each dialog it opens is
// its own component; a task made by Clonar or Criar a partir desta opens in its window over its
// board, so the person sees what was made.
import type { StageResponse, TaskResponse, TaskWriteResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCan } from '../permissions/can.js';
import { meQuery } from '../queries.js';
import { ShareTaskDialog } from '../task/ShareTaskDialog.js';
import { deliveryStage } from '../task/stages.js';
import { useOpenInWindowOnce } from '../task/taskOpening.js';
import { CloneDialog } from './CloneDialog.js';
import { DeleteTaskDialog } from './DeleteTaskDialog.js';
import { More } from './icons.js';
import { NewTaskDialog } from './NewTaskDialog.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

type OpenDialog = 'clone' | 'createFrom' | 'share' | 'delete' | null;

export function CardMenu({
  task,
  stages,
  canChangeTask = true,
  onDeliver,
  onDeleted,
}: {
  task: TaskResponse;
  /** False: Entregar and Apagar are left out (someone who may not edit the task). */
  canChangeTask?: boolean;
  /** The task's board's stages: "Entregar tarefa" moves it to the first `done` one. */
  stages: readonly StageResponse[];
  /** Moves the task to `stageId` the way the caller moves tasks (so the delivery prompt shows). */
  onDeliver: (stageId: string) => void;
  /** After Apagar; a card needs nothing (it leaves the board), the task screen leaves. */
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const label = t('taskMenu.label', { number: task.number });
  // Clonar and Criar a partir desta make a task; Apagar deletes one (spec §23 switches).
  const mayCreateTasks = useCan('tasks.create');
  const mayDeleteTasks = useCan('tasks.delete');
  // Guests see no other people, so there is nobody to offer them.
  const me = useQuery(meQuery);
  const mayShare = me.data !== undefined && me.data.role !== 'guest';

  const delivery = deliveryStage(stages);
  const isDelivered = stages.some(
    (stage) => stage.id === task.stageId && stage.timeBehaviour === 'done',
  );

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
            <MenuItem
              autoFocus
              onSelect={() => choose(() => openWindow(task.number, task.boardId))}
            >
              {t('taskWindow.open')}
            </MenuItem>
            {mayCreateTasks && (
              <>
                <MenuItem onSelect={() => choose(() => setDialog('clone'))}>
                  {t('taskMenu.clone')}
                </MenuItem>
                <MenuItem onSelect={() => choose(() => setDialog('createFrom'))}>
                  {t('taskMenu.createFrom')}
                </MenuItem>
              </>
            )}
            {mayShare && (
              <MenuItem onSelect={() => choose(() => setDialog('share'))}>
                {t('taskMenu.share')}
              </MenuItem>
            )}
            {canChangeTask && (
              <MenuItem
                disabled={delivery === null || isDelivered}
                onSelect={() => choose(() => delivery && onDeliver(delivery.id))}
              >
                {t('taskMenu.deliver')}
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
      {dialog === 'clone' && (
        <CloneDialog task={task} onClose={() => setDialog(null)} onCloned={showMade} />
      )}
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
