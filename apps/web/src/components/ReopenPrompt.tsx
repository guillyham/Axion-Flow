// Reabrir: the small dialog that asks why a finished task (delivered or aborted) is being reopened.
// A finished task's content is locked until it is reopened (packages/db/src/editability.ts), and
// each reopening is recorded with its reason for reports (`task.reopened`).
//
// It opens from Reabrir on the task screen (which also asks where the task goes back to), from the
// stage stepper, and after a drop on the board that takes a card out of a done column. The reason
// is optional: Reabrir with nothing chosen reopens without one. Cancelar (or Esc) reopens nothing;
// after a drop, the card goes back to where it was.
//
// Quadro and "Voltar para" are searchable selects (SelectField.tsx).
//
// Moves happen on the board, in the task tab and in the task window, so the dialog lives once,
// above every screen (like the delivery prompt): `ReopenPromptProvider` shows it and
// `useAskReopen()` asks, answering with the stage and the reason, or null when cancelled.
import { type ReopenReasonInput, type TaskReopenOptions } from '@rr/shared';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { SelectField, type SelectChoice } from './SelectField.js';
import { useModal } from './useModal.js';
import { api } from '../api.js';

/** A stage the task can go back to. */
export type ReopenStage = { id: string; name: string };

export type ReopenRequest = {
  taskNumber: number;
  /** Real task moves recheck board availability when the dialog opens. */
  checkBoard?: boolean;
  /** The done stage it leaves ("Entregue"). */
  fromStageName: string;
  /** Where it goes: one stage already chosen (a drop, the stepper), or a choice with a default. */
  to: { stage: ReopenStage } | { choices: ReopenStage[]; defaultStageId: string };
};

export type ReopenAnswer = { stageId: string; boardId?: string; reason: ReopenReasonInput };

type Ask = (request: ReopenRequest) => Promise<ReopenAnswer | null>;

const AskContext = createContext<Ask>(() => Promise.resolve(null));

/** Opens the Reabrir dialog; resolves with the stage and reason, or null when cancelled. */
export function useAskReopen(): Ask {
  return useContext(AskContext);
}

type Pending = { request: ReopenRequest; resolve: (answer: ReopenAnswer | null) => void };

export function ReopenPromptProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const ask = useCallback<Ask>(
    (request) => new Promise((resolve) => setPending({ request, resolve })),
    [],
  );
  const finish = (answer: ReopenAnswer | null) => {
    pending?.resolve(answer);
    setPending(null);
  };
  return (
    <AskContext.Provider value={ask}>
      {children}
      {pending && <ReopenDialog request={pending.request} onFinish={finish} />}
    </AskContext.Provider>
  );
}

function ReopenDialog({
  request,
  onFinish,
}: {
  request: ReopenRequest;
  onFinish: (answer: ReopenAnswer | null) => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(() => onFinish(null));
  const headingId = useId();
  const textId = useId();
  const { to } = request;
  const [stageId, setStageId] = useState('stage' in to ? to.stage.id : to.defaultStageId);
  const [note, setNote] = useState('');
  const [options, setOptions] = useState<TaskReopenOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [boardId, setBoardId] = useState('');
  useEffect(() => {
    if (!request.checkBoard) return;
    let active = true;
    void api
      .taskReopenOptions(request.taskNumber)
      .then((data) => {
        if (active) setOptions(data);
      })
      .catch((error: unknown) => {
        if (active) setError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      active = false;
    };
  }, [request.checkBoard, request.taskNumber]);
  const relocating = options?.requiresBoardChange === true;
  const destination = options?.boards.find((board) => board.id === boardId);
  const ready =
    (!request.checkBoard || options !== null) &&
    error === null &&
    (!relocating || destination?.stages.some((stage) => stage.id === stageId) === true);
  const toName = 'stage' in to ? to.stage.name : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    const reason: ReopenReasonInput = {};
    if (note.trim() !== '') reason.note = note.trim();
    onFinish({ stageId, reason, ...(relocating ? { boardId } : {}) });
  };

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      aria-labelledby={headingId}
      aria-describedby={textId}
      onCancel={modal.onCancel}
    >
      <form className="modal__form" onSubmit={submit}>
        <div className="modal__header">
          <h2 className="modal__title" id={headingId}>
            {t('reopen.heading', { number: request.taskNumber })}
          </h2>
        </div>
        <div className="modal__body">
          <p className="modal__text" id={textId}>
            {relocating
              ? t('reopen.closedBoard')
              : toName === null
                ? t('reopen.explanation', { from: request.fromStageName })
                : t('reopen.explanationTo', { from: request.fromStageName, to: toName })}
          </p>
          {request.checkBoard && options === null && !error && <LoadingPlaceholder rows={2} />}
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          {relocating && (
            <>
              {options.boards.length === 0 && <p role="status">{t('reopen.noOpenBoards')}</p>}
              <LabelledSelect
                label={t('reopen.board')}
                value={boardId}
                choices={choicesOf(options.boards)}
                placeholder={t('reopen.chooseBoard')}
                onChange={(id) => {
                  setBoardId(id);
                  setStageId(options.boards.find((board) => board.id === id)?.stages[0]?.id ?? '');
                }}
              />
              <LabelledSelect
                label={t('reopen.backTo')}
                value={stageId}
                choices={choicesOf(destination?.stages ?? [])}
                placeholder={t('reopen.chooseBoard')}
                disabled={!destination}
                onChange={setStageId}
              />
            </>
          )}
          {!relocating && 'choices' in to && (
            <LabelledSelect
              label={t('reopen.backTo')}
              value={stageId}
              choices={choicesOf(to.choices)}
              onChange={setStageId}
            />
          )}
          <label className="form-field">
            {t('reopen.reason')}
            <textarea
              className="input"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={() => onFinish(null)}>
            {t('dialog.cancel')}
          </button>
          <button type="submit" className="button" disabled={!ready} autoFocus>
            {t('reopen.confirm')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Boards or stages as the choices of a select. */
function choicesOf(places: readonly { id: string; name: string }[]): SelectChoice[] {
  return places.map((place) => ({ value: place.id, label: place.name }));
}

/** A searchable select under its label, as the dialog's other fields are. */
function LabelledSelect({
  label,
  value,
  choices,
  placeholder,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly SelectChoice[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const fieldId = useId();
  return (
    // A div, not a wrapping label: a click on an option inside a label would reopen the list.
    <div className="form-field">
      <label htmlFor={fieldId}>{label}</label>
      <SelectField
        id={fieldId}
        label={label}
        value={value}
        choices={choices}
        placeholder={placeholder}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
