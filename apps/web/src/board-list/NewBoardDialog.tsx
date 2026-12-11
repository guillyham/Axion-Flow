// "Novo quadro" on Quadros, in two short steps (owner choice B3, 2026-12-03). 1 · Quadro: the
// board's name, its sprint, and the board to copy automations from (user request 2026-11-29: by
// default the newest sprint, whose columns, Tarefas seguintes and Regras de colunas come along).
// "Copiar automações de" is a searchable select (SelectField.tsx).
// 2 · Quem vê: the teams that see it and the people put on it from the start, as chips, like
// Configurações do quadro › Acesso. One request (`POST /boards`) at the end: the person creating
// it becomes its admin, the others plain members, each added with its own event on the server. A
// column rule the copy could not place is listed before the dialog closes, so nobody thinks it
// came along.
import type { CreateBoardBody, CreatedBoardResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { skippedRuleText } from '../automations/columnRuleText.js';
import { newestBoard, newestNumberFirst } from '../components/boardOrder.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { useModal } from '../components/useModal.js';
import { boardsQuery, keys, teamsQuery, usersQuery } from '../queries.js';
import { peopleToOffer } from './boardListRules.js';
import { ChipPicker } from '../components/ChipPicker.js';
import { SprintFields, canSaveSprint, type SprintDraft } from './SprintFields.js';
import { TeamChips } from './TeamChips.js';

export function NewBoardDialog({ myId, onClose }: { myId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const [step, setStep] = useState<Step>('board');
  const [name, setName] = useState('');
  const [sprint, setSprint] = useState<SprintDraft>({ isSprint: false, startsOn: '', endsOn: '' });
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  // null: the newest board, picked once the list arrives; '': "Não copiar".
  const [copyFromId, setCopyFromId] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[] | null>(null);
  const boards = useQuery(boardsQuery);
  const copyFrom = copyFromId ?? newestBoard(boards.data ?? [])?.id ?? '';

  const create = useMutation({
    mutationFn: (body: CreateBoardBody) => api.createBoard(body),
    onSuccess: async (created: CreatedBoardResponse) => {
      await queryClient.invalidateQueries({ queryKey: keys.boards });
      const left = created.automationCopy?.skippedColumnRules ?? [];
      if (left.length === 0) onClose();
      else setSkipped(left.map((rule) => skippedRuleText(t, rule)));
    },
  });

  const canContinue = name.trim() !== '' && canSaveSprint(sprint);
  const canCreate = canContinue && !create.isPending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step === 'board') {
      if (canContinue) setStep('access');
      return;
    }
    if (!canCreate) return;
    const copy = copyFrom === '' ? {} : { copyAutomationsFromBoardId: copyFrom };
    create.mutate({
      name: name.trim(),
      teamIds,
      memberIds,
      isSprint: sprint.isSprint,
      sprintStartsOn: sprint.startsOn || null,
      sprintEndsOn: sprint.endsOn || null,
      ...copy,
    });
  };

  if (skipped !== null) {
    return (
      <dialog
        ref={modal.ref}
        className="modal board-dialog"
        aria-labelledby={headingId}
        onCancel={modal.onCancel}
      >
        <div className="modal__form">
          <div className="modal__header">
            <h2 className="modal__title" id={headingId}>
              {t('boardList.new.heading')}
            </h2>
          </div>
          <div className="modal__body">
            <p className="modal__text">{t('boardList.new.copySkipped')}</p>
            <ul className="board-dialog__skipped">
              {skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div className="modal__footer">
            <button type="button" className="button" autoFocus onClick={onClose}>
              {t('boardList.new.close')}
            </button>
          </div>
        </div>
      </dialog>
    );
  }

  return (
    <dialog
      ref={modal.ref}
      className="modal board-dialog"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      {/* Past the first step its name box is gone, but what was typed is still to be saved. */}
      <form className="modal__form" data-unsaved={step !== 'board' || undefined} onSubmit={submit}>
        <div className="modal__header board-dialog__header">
          <h2 className="modal__title" id={headingId}>
            {t('boardList.new.heading')}
          </h2>
          <Steps current={step} />
        </div>
        {step === 'board' && (
          <div className="modal__body">
            <label className="form-field">
              {t('boardList.new.name')}
              <input
                className="input"
                required
                maxLength={255}
                autoFocus
                placeholder={t('boardList.new.namePlaceholder')}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <SprintFields value={sprint} onChange={setSprint} />
            <CopyFromField boards={boards.data ?? []} value={copyFrom} onChange={setCopyFromId} />
          </div>
        )}
        {step === 'access' && (
          <div className="modal__body">
            <TeamsField teamIds={teamIds} onChange={setTeamIds} />
            <MembersField myId={myId} memberIds={memberIds} onChange={setMemberIds} />
            {create.isError && (
              <p className="error-text" role="alert">
                {t('boardList.new.failed', { message: create.error.message })}
              </p>
            )}
          </div>
        )}
        <div className="modal__footer">
          {step === 'board' ? (
            <>
              <button type="button" className="button button--ghost" onClick={onClose}>
                {t('dialog.cancel')}
              </button>
              <button type="submit" className="button" disabled={!canContinue}>
                {t('boardList.new.next')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button button--ghost board-dialog__back"
                onClick={() => setStep('board')}
              >
                {t('boardList.new.back')}
              </button>
              <button type="submit" className="button" disabled={!canCreate}>
                {t('boardList.new.submit')}
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}

type Step = 'board' | 'access';

/** 1 Quadro · 2 Quem vê, the current one marked. */
function Steps({ current }: { current: Step }) {
  const { t } = useTranslation();
  const steps: Step[] = ['board', 'access'];
  return (
    <ol className="board-steps" aria-label={t('boardList.new.stepsLabel')}>
      {steps.map((step, index) => (
        <li
          key={step}
          className="board-steps__step"
          aria-current={step === current ? 'step' : undefined}
        >
          <span className="board-steps__number" aria-hidden="true">
            {index + 1}
          </span>
          {t(`boardList.new.steps.${step}`)}
        </li>
      ))}
    </ol>
  );
}

/** Equipes: the company's teams to open the board to. */
function TeamsField({
  teamIds,
  onChange,
}: {
  teamIds: readonly string[];
  onChange: (teamIds: string[]) => void;
}) {
  const teams = useQuery(teamsQuery);
  return (
    <TeamChips
      teams={teams.data ?? []}
      chosenIds={teamIds}
      onAdd={(teamId) => onChange([...teamIds, teamId])}
      onRemove={(teamId) => onChange(teamIds.filter((id) => id !== teamId))}
    />
  );
}

/** Pessoas: anyone active besides the person creating it, who is on it already as admin. */
function MembersField({
  myId,
  memberIds,
  onChange,
}: {
  myId: string;
  memberIds: readonly string[];
  onChange: (memberIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const users = useQuery(usersQuery);
  const namesById = new Map((users.data ?? []).map((user) => [user.id, user.name]));
  const chips = memberIds.map((id) => ({ id, name: namesById.get(id) ?? '', canRemove: true }));
  const options = peopleToOffer(users.data ?? [], [myId, ...memberIds]).map((person) => ({
    id: person.id,
    name: person.name,
  }));

  return (
    <ChipPicker
      label={t('boardList.new.members')}
      hint={t('boardList.new.membersHint')}
      chips={chips}
      options={options}
      addLabel={t('boardList.access.addPerson')}
      addText={t('boardList.access.addPersonShort')}
      removeLabel={(chip) => t('boardList.new.removeMember', { name: chip.name })}
      emptyText={t('boardList.new.onlyYou')}
      onAdd={(userId) => onChange([...memberIds, userId])}
      onRemove={(userId) => onChange(memberIds.filter((id) => id !== userId))}
    />
  );
}

/** "Copiar automações de": the boards newest first, or "Não copiar". */
function CopyFromField({
  boards,
  value,
  onChange,
}: {
  boards: readonly { id: string; name: string }[];
  value: string;
  onChange: (boardId: string) => void;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const hintId = useId();
  const label = t('boardList.new.copyFrom');
  const choices: SelectChoice[] = [
    { value: '', label: t('boardList.new.copyNothing') },
    ...newestNumberFirst(boards).map((board) => ({ value: board.id, label: board.name })),
  ];
  return (
    // A div, not a wrapping label: a click on an option inside a label would reopen the list.
    <div className="form-field">
      <label htmlFor={fieldId}>{label}</label>
      <SelectField
        id={fieldId}
        label={label}
        value={value}
        choices={choices}
        describedBy={hintId}
        onChange={onChange}
      />
      <span className="board-dialog__hint" id={hintId}>
        {t('boardList.new.copyHint')}
      </span>
    </div>
  );
}
