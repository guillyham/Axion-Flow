// Asks the person who moved a task into a "Criar em outro quadro" rule's column before the rule
// creates its task and steps (owner, 2026-12-10: "the prompt has to show up to the user that moves
// the task to the stage that procs the events"; ask before creating). **Criar** runs each rule
// (`POST /tasks/:number/rule-tasks/:automationId`); **Agora não** leaves them waiting, with a
// Criar in the task's Tarefas encadeadas. Shown by `FollowupPromptProvider` after any next-step
// question the same move asked.
import type { RuleTasksOfferResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useModal } from './useModal.js';

/** An offer's key: one rule on one task. */
const keyOf = (offer: RuleTasksOfferResponse) => `${offer.taskNumber} ${offer.automationId}`;

export function RuleTasksPrompt({
  offers,
  onClose,
}: {
  offers: readonly RuleTasksOfferResponse[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  // Each rule runs once: after a failure, Criar again runs only those not done yet.
  const done = useRef(new Set<string>());
  const create = useMutation({
    mutationFn: async () => {
      for (const offer of offers) {
        if (done.current.has(keyOf(offer))) continue;
        await api.createRuleTasks(offer.taskNumber, offer.automationId);
        done.current.add(keyOf(offer));
      }
    },
    // Nothing to reload: the rule's live events reload the boards and the tasks it changed.
    onSuccess: onClose,
  });
  const [only] = offers;
  const isOne = offers.length === 1 && only !== undefined;

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role="alertdialog"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {isOne
            ? t('ruleTasksPrompt.question', { board: only.targetBoardName })
            : t('ruleTasksPrompt.questionMany')}
        </h2>
        <ul className="rule-tasks-prompt__list">
          {offers.map((offer) => (
            <li key={keyOf(offer)}>
              <OfferLine offer={offer} isAlone={isOne} />
            </li>
          ))}
        </ul>
        <p className="modal__text">{t('ruleTasksPrompt.hint')}</p>
        {create.isError && (
          <p className="error-text" role="alert">
            {t('followupPrompt.failed', { message: create.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('followupPrompt.notNow')}
        </button>
        <button
          type="button"
          className="button"
          autoFocus
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          {t('followupPrompt.create')}
        </button>
      </div>
    </dialog>
  );
}

/**
 * "Implementação Web · depois Revisar o código, Testar funcionalidade"; among several, also the
 * task and the board ("#N · Implementação Web em Sprint 161 · depois …").
 */
function OfferLine({ offer, isAlone }: { offer: RuleTasksOfferResponse; isAlone: boolean }) {
  const { t } = useTranslation();
  const steps = offer.followupTypeNames.join(', ');
  return (
    <>
      {!isAlone && <span className="rule-tasks-prompt__task">#{offer.taskNumber} · </span>}
      <strong>{offer.createdTypeName}</strong>
      {!isAlone && ` ${t('ruleTasksPrompt.onBoard', { board: offer.targetBoardName })}`}
      {steps !== '' && (
        <span className="rule-tasks-prompt__steps">
          {' · '}
          {t('ruleTasksPrompt.then', { steps })}
        </span>
      )}
    </>
  );
}
