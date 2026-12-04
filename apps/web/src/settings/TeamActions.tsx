// A team's own icon actions in Configurações › Equipes, next to Editar and Arquivar: Bloquear /
// Desbloquear (a locked team's boards take no new task or column, and no new board joins it) and
// Apagar, which asks first and is disabled, with its reason, while any of the team's boards holds
// a task. The server decides in the end: a task that arrived meanwhile makes it answer 409, shown
// in the dialog as the reason.
import type { TeamResponse } from '@rr/shared';
import { useMutation, useQueryClient, type QueryFilters } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Lock, Trash, Unlock } from '../components/icons.js';
import { useModal } from '../components/useModal.js';
import { keys } from '../queries.js';
import { IconAction } from './RowActions.js';
import { useListSave } from './useListSave.js';

/** The "Bloqueada" chip of a locked team's row. */
export function TeamLockedChip() {
  const { t } = useTranslation();
  return (
    <span className="settings-row__archived" title={t('settings.teams.lockedHint')}>
      <Lock />
      {t('settings.teams.locked')}
    </span>
  );
}

export function TeamLockButton({
  team,
  refresh,
}: {
  team: TeamResponse;
  refresh: readonly QueryFilters[];
}) {
  const { t } = useTranslation();
  const lock = useListSave((isLocked: boolean) => api.updateTeam(team.id, { isLocked }), refresh);
  const action = team.isLocked ? 'unlock' : 'lock';

  return (
    <IconAction
      icon={team.isLocked ? <Unlock /> : <Lock size={16} />}
      word={t(`settings.teams.${action}`)}
      label={t(`settings.teams.${action}Of`, { name: team.name })}
      disabled={lock.isPending}
      onClick={() => lock.mutate(!team.isLocked)}
    />
  );
}

export function TeamDeleteButton({
  team,
  refresh,
}: {
  team: TeamResponse;
  refresh: readonly QueryFilters[];
}) {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  // Only those who may manage teams are told whether a team has tasks; the others see no Apagar.
  if (team.hasTasks === undefined) return null;
  const reason = team.hasTasks ? t('settings.teams.deleteBlocked') : undefined;

  return (
    <>
      <IconAction
        icon={<Trash />}
        word={t('settings.teams.delete')}
        label={t('settings.teams.deleteOf', { name: team.name })}
        reason={reason}
        disabled={team.hasTasks}
        isDanger
        onClick={() => setIsAsking(true)}
      />
      {isAsking && (
        <DeleteTeamDialog team={team} refresh={refresh} onClose={() => setIsAsking(false)} />
      )}
    </>
  );
}

function DeleteTeamDialog({
  team,
  refresh,
  onClose,
}: {
  team: TeamResponse;
  refresh: readonly QueryFilters[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteTeam(team.id),
    onSuccess: async () => {
      await Promise.all(refresh.map((filters) => queryClient.invalidateQueries(filters)));
      // Its boards stay, closed to it.
      void queryClient.invalidateQueries({ queryKey: keys.boards });
      onClose();
    },
  });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role="alertdialog"
      aria-labelledby={headingId}
      aria-describedby={textId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('settings.teams.deleteDialog.question', { name: team.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.teams.deleteDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('settings.teams.deleteDialog.failed', { message: remove.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button button--danger"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          {t('settings.teams.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
