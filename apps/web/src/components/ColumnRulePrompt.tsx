// What a person sees when a move is refused by the column's rules (Regras de colunas, user request
// 2026-11-29). The server refuses with `column_requirements_unmet`, naming what is missing; this
// dialog says it in pt-BR and offers what to do:
// - everyone: "Anexar arquivo", which uploads a file to the task and tries the move again;
// - someone whose profile has "Mover tarefas sem cumprir os requisitos" (the refusal says so in
//   `canOverride`): "Esta tarefa não tem o anexo .sql exigido. Entregar mesmo assim?", and
//   confirming sends the move again with `overrideColumnRules`, which the server records.
// Cancelar (or Esc) leaves the task where it was.
//
// Moves happen on the board, in the task tab, in Eu and through play, so the dialog lives once,
// above every screen (like the Reabrir dialog): `ColumnRulePromptProvider` shows it and
// `useColumnRules()` wraps a move: it runs the move, and on that refusal asks, then runs it again.
import type { ColumnRequirementsUnmetDetails } from '@rr/shared';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { overrideQuestion, refusalText, unmetDetails } from '../automations/columnRuleText.js';
import { Paperclip } from './icons.js';
import { useModal } from './useModal.js';

/** Which task the move is for, and whether its column is the delivery one (for the wording). */
export type ColumnRuleMove = { taskNumber: number; isDelivery: boolean };

/** The move to run: `override` is true once the person confirmed moving in anyway. */
export type Attempt<T> = (override: boolean) => Promise<T>;

/** Runs `attempt`; null when the person gave up after a refusal by the column's rules. */
type RunWithColumnRules = <T>(move: ColumnRuleMove, attempt: Attempt<T>) => Promise<T | null>;

type Answer = 'attached' | 'override' | null;
type Pending = {
  move: ColumnRuleMove;
  details: ColumnRequirementsUnmetDetails;
  resolve: (answer: Answer) => void;
};

const RunContext = createContext<RunWithColumnRules>(async (_move, attempt) => attempt(false));

/** Wraps a move so a refusal by the column's rules asks the person instead of failing. */
export function useColumnRules(): RunWithColumnRules {
  return useContext(RunContext);
}

/** The refusal's details, when `error` is a refusal by the column's rules. */
function refusalOf(error: unknown): ColumnRequirementsUnmetDetails | null {
  if (!(error instanceof ApiError) || error.code !== 'column_requirements_unmet') return null;
  return unmetDetails(error.details);
}

export function ColumnRulePromptProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);

  const ask = useCallback(
    (move: ColumnRuleMove, details: ColumnRequirementsUnmetDetails) =>
      new Promise<Answer>((resolve) => setPending({ move, details, resolve })),
    [],
  );

  const run = useCallback<RunWithColumnRules>(
    async (move, attempt) => {
      let override = false;
      // Again after each file attached, until the move goes through or the person gives up.
      for (;;) {
        try {
          return await attempt(override);
        } catch (error) {
          const details = refusalOf(error);
          if (details === null) throw error;
          const answer = await ask(move, details);
          if (answer === null) return null;
          override = answer === 'override';
        }
      }
    },
    [ask],
  );

  const finish = (answer: Answer) => {
    pending?.resolve(answer);
    setPending(null);
  };

  return (
    <RunContext.Provider value={run}>
      {children}
      {pending && <ColumnRuleDialog pending={pending} onFinish={finish} />}
    </RunContext.Provider>
  );
}

function ColumnRuleDialog({
  pending,
  onFinish,
}: {
  pending: Pending;
  onFinish: (answer: Answer) => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(() => onFinish(null));
  const headingId = useId();
  const textId = useId();
  const { move, details } = pending;
  const fileInput = useRef<HTMLInputElement>(null);
  const [isAttaching, setIsAttaching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const attach = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setIsAttaching(true);
    setProblem(null);
    try {
      await api.uploadAttachment(move.taskNumber, file);
      onFinish('attached');
    } catch (error) {
      setProblem(t('columnRules.attachFailed', { message: (error as Error).message }));
      setIsAttaching(false);
    }
  };

  const ask = details.canOverride ? overrideQuestion(t, details, move.isDelivery) : null;
  const needsAttachment = details.unmet.some(
    (rule) => rule.requirement.kind === 'attachment_extension',
  );

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small column-rule-prompt"
      role="alertdialog"
      aria-labelledby={headingId}
      aria-describedby={textId}
      onCancel={modal.onCancel}
    >
      <div className="modal__form">
        <div className="modal__header">
          <h2 className="modal__title" id={headingId}>
            {t('columnRules.title', { stage: details.stageName })}
          </h2>
        </div>
        <div className="modal__body" id={textId}>
          {ask === null ? (
            <p className="modal__text">{refusalText(t, details)}</p>
          ) : (
            <>
              <p className="modal__text">{ask.lack}</p>
              <p className="modal__text column-rule-prompt__question">{ask.question}</p>
            </>
          )}
          {problem !== null && (
            <p className="error-text" role="alert">
              {problem}
            </p>
          )}
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={() => onFinish(null)}>
            {t('columnRules.cancel')}
          </button>
          {needsAttachment && (
            <>
              <input
                ref={fileInput}
                type="file"
                className="visually-hidden"
                tabIndex={-1}
                aria-label={t('columnRules.attachOf', { number: move.taskNumber })}
                onChange={attach}
              />
              <button
                type="button"
                className={ask === null ? 'button' : 'button button--outline'}
                disabled={isAttaching}
                autoFocus={ask === null}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip />
                {isAttaching ? t('columnRules.attaching') : t('columnRules.attach')}
              </button>
            </>
          )}
          {ask !== null && (
            <button type="button" className="button" autoFocus onClick={() => onFinish('override')}>
              {move.isDelivery ? t('columnRules.confirmDeliver') : t('columnRules.confirmMove')}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
