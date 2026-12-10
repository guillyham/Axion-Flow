// Team specialities are edited in a settings modal; an empty selection keeps suggestions unrestricted.
import type { TeamResponse } from '@rr/shared';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys, taskTypesQuery, teamTaskTypesQuery } from '../queries.js';
import { useModal } from '../components/useModal.js';
import { TabState } from './TabState.js';
export function TeamTaskTypes({ team }: { team: TeamResponse }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="button button--outline" onClick={() => setOpen(true)}>
        {t('capacity.teamTypes')}
      </button>
      {open && <TeamTypesDialog team={team} onClose={() => setOpen(false)} />}
    </>
  );
}
function TeamTypesDialog({ team, onClose }: { team: TeamResponse; onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const heading = useId();
  const saved = useQuery(teamTaskTypesQuery(team.id));
  const types = useQuery(taskTypesQuery);
  return (
    <dialog className="modal" ref={modal.ref} onCancel={modal.onCancel} aria-labelledby={heading}>
      <div className="modal__header">
        <h2 className="modal__title" id={heading}>
          {t('capacity.teamTypes')} · {team.name}
        </h2>
      </div>
      {saved.data && types.data ? (
        <TeamTypesForm
          team={team}
          saved={saved.data.taskTypeIds}
          types={types.data}
          onClose={onClose}
        />
      ) : (
        <div className="modal__body">
          {/* Placeholder rows where the types will be while they come, as in the panel. */}
          <TabState error={saved.error ?? types.error} rows={3} />
          <button type="button" className="button" onClick={onClose}>
            {t('dialog.close')}
          </button>
        </div>
      )}
    </dialog>
  );
}
function TeamTypesForm({
  team,
  saved,
  types,
  onClose,
}: {
  team: TeamResponse;
  saved: string[];
  types: { id: string; name: string; isHidden: boolean }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [selected, setSelected] = useState(saved);
  const save = useMutation({
    mutationFn: () => api.setTeamTaskTypes(team.id, selected),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['team-task-types', team.id] });
      void client.invalidateQueries({ queryKey: keys.capacity });
      onClose();
    },
  });
  return (
    <form
      className="modal__form"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="modal__body">
        <p className="modal__text">{t('capacity.teamTypesHint')}</p>
        {types
          .filter((type) => !type.isHidden || selected.includes(type.id))
          .map((type) => (
            <label className="check" key={type.id}>
              <input
                type="checkbox"
                checked={selected.includes(type.id)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, type.id]
                      : selected.filter((id) => id !== type.id),
                  )
                }
              />
              {type.name}
            </label>
          ))}
        {save.isError && (
          <p className="error-text" role="alert">
            {save.error.message}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="submit" className="button" disabled={save.isPending}>
          {t('boardList.sprintDates.save')}
        </button>
      </div>
    </form>
  );
}
