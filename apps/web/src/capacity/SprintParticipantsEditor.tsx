// Inline sprint staffing: selecting capacity never changes board access or task assignments.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { api } from '../api.js';
import { boardPeopleQuery, boardQuery, keys, usersQuery } from '../queries.js';
import { canOnBoard } from '../permissions/can.js';
import { CapacityHint } from './CapacityHint.js';

export function SprintParticipantsEditor({
  boardId,
  selectedIds,
}: {
  boardId: string;
  selectedIds: string[];
}) {
  const { t } = useTranslation();
  const board = useQuery(boardQuery(boardId));
  const [editing, setEditing] = useState(false);
  if (!board.data || !canOnBoard(board.data, 'boards.edit_settings')) return null;
  return editing ? (
    <Editor boardId={boardId} initialIds={selectedIds} onClose={() => setEditing(false)} />
  ) : (
    <button
      type="button"
      className="button button--outline capacity-participants-toggle"
      onClick={() => setEditing(true)}
    >
      {t('capacity.editParticipants')}
    </button>
  );
}

function Editor({
  boardId,
  initialIds,
  onClose,
}: {
  boardId: string;
  initialIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const people = useQuery(usersQuery);
  const eligible = useQuery(boardPeopleQuery(boardId));
  const [selected, setSelected] = useState(initialIds);
  const [search, setSearch] = useState('');
  const save = useMutation({
    mutationFn: () => api.setSprintParticipants(boardId, selected),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.capacity }),
        client.invalidateQueries({ queryKey: keys.teamOverview }),
      ]);
      onClose();
    },
  });
  const allowed = new Set(eligible.data?.userIds ?? []);
  const choices = (people.data ?? []).filter(
    (person) =>
      allowed.has(person.id) &&
      person.name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')),
  );
  const loading = people.isPending || eligible.isPending;
  const failed = people.isError || eligible.isError;
  return (
    <section className="capacity-participants" aria-label={t('capacity.participants')}>
      <div className="capacity-participants__heading">
        <h4>{t('capacity.selectParticipants')}</h4>
        <CapacityHint label={t('capacity.participants')} text={t('capacity.participantsHint')} />
      </div>
      <input
        className="input"
        type="search"
        aria-label={t('capacity.searchParticipants')}
        placeholder={t('capacity.searchParticipants')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {loading ? (
        <LoadingPlaceholder rows={4} />
      ) : failed ? (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      ) : (
        <div className="capacity-participants__list">
          {choices.map((person) => (
            <label className="check" key={person.id}>
              <input
                type="checkbox"
                checked={selected.includes(person.id)}
                disabled={save.isPending}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, person.id]
                      : selected.filter((id) => id !== person.id),
                  )
                }
              />
              {person.name}
            </label>
          ))}
          {choices.length === 0 && <p>{t('capacity.noMatchingPeople')}</p>}
        </div>
      )}
      {save.isError && (
        <p className="error-text" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="capacity-summary__actions">
        <button
          type="button"
          className="button button--outline"
          disabled={save.isPending}
          onClick={onClose}
        >
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button"
          disabled={loading || failed || save.isPending}
          onClick={() => save.mutate()}
        >
          {t('capacity.saveParticipants')}
        </button>
      </div>
    </section>
  );
}
