// The delivery prompt (spec §22, plan Decision 6): when a move delivers a task and its chain has a
// next follow-up still to be created, the move's answer carries `nextFollowup`, and whoever made
// the move asks "Criar a próxima tarefa: <title>?". Nothing is created or opened by itself:
// **Criar** creates it in the board's Backlog, **Agora não** leaves it pending (the chain panel
// keeps a Criar button on it).
//
// Moves happen on the board, in the task tab and in the task window, so the prompt lives once,
// above every screen: `FollowupPromptProvider` shows it, `useOfferFollowup()` asks for it. A move
// into a column whose board rules would create tasks elsewhere asks about those next
// (RuleTasksPrompt.tsx); `useOfferAfterMove()` asks for both.
import type { NextFollowupResponse, RuleTasksOfferResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { FollowupListPrompt } from './FollowupListPrompt.js';
import { RuleTasksPrompt } from './RuleTasksPrompt.js';
import { useModal } from './useModal.js';

type Offer = (followup: NextFollowupResponse | null) => void;
type OfferMany = (followups: readonly NextFollowupResponse[]) => void;

/** What a move (or a bulk move) answered that may need asking. */
export type MoveAnswer = {
  nextFollowup?: NextFollowupResponse | null;
  nextFollowups?: readonly NextFollowupResponse[];
  ruleOffers: readonly RuleTasksOfferResponse[];
};

const OfferContext = createContext<{
  offerFollowups: OfferMany;
  offerRuleTasks: (offers: readonly RuleTasksOfferResponse[]) => void;
}>({ offerFollowups: () => undefined, offerRuleTasks: () => undefined });

/** Shows the prompt for a move's `nextFollowup`; a `null` one (nothing to offer) is ignored. */
export function useOfferFollowup(): Offer {
  const { offerFollowups } = useContext(OfferContext);
  return useCallback(
    (followup) => offerFollowups(followup === null ? [] : [followup]),
    [offerFollowups],
  );
}

/**
 * Shows the prompt once for every follow-up a bulk delivery left (spec §27: "the follow-up prompt
 * is shown once, listing the tasks that have a next follow-up"); an empty list is ignored.
 */
export function useOfferFollowups(): OfferMany {
  return useContext(OfferContext).offerFollowups;
}

/**
 * Everything a move asks its mover: the chain's next step (`nextFollowup`, or a bulk move's
 * `nextFollowups`), then what the board rules of the column it entered would create
 * (`ruleOffers`, RuleTasksPrompt.tsx). Each question waits for the one before.
 */
export function useOfferAfterMove(): (answer: MoveAnswer) => void {
  const { offerFollowups, offerRuleTasks } = useContext(OfferContext);
  return useCallback(
    (answer) => {
      const single = answer.nextFollowup ? [answer.nextFollowup] : [];
      offerFollowups(answer.nextFollowups ?? single);
      offerRuleTasks(answer.ruleOffers);
    },
    [offerFollowups, offerRuleTasks],
  );
}

export function FollowupPromptProvider({ children }: { children: ReactNode }) {
  const [offered, setOffered] = useState<readonly NextFollowupResponse[]>([]);
  const [ruleOffers, setRuleOffers] = useState<readonly RuleTasksOfferResponse[]>([]);
  const offerFollowups = useCallback<OfferMany>((followups) => {
    if (followups.length > 0) setOffered(followups);
  }, []);
  const offerRuleTasks = useCallback((offers: readonly RuleTasksOfferResponse[]) => {
    if (offers.length > 0) setRuleOffers(offers);
  }, []);
  const value = useMemo(
    () => ({ offerFollowups, offerRuleTasks }),
    [offerFollowups, offerRuleTasks],
  );
  const close = () => setOffered([]);
  const [only] = offered;
  return (
    <OfferContext.Provider value={value}>
      {children}
      {offered.length === 1 && only && (
        <FollowupPrompt key={only.id} followup={only} onClose={close} />
      )}
      {offered.length > 1 && <FollowupListPrompt followups={offered} onClose={close} />}
      {offered.length === 0 && ruleOffers.length > 0 && (
        <RuleTasksPrompt offers={ruleOffers} onClose={() => setRuleOffers([])} />
      )}
    </OfferContext.Provider>
  );
}

function FollowupPrompt({
  followup,
  onClose,
}: {
  followup: NextFollowupResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();

  const create = useMutation({
    mutationFn: () => api.createFollowup(followup.id),
    // Nothing to reload here: the follow-up's live event (or, for one someone else created
    // first, theirs) reloads every chain panel and the board it went to (live/eventKeys.ts).
    onSuccess: onClose,
  });
  // Two people delivered at once and the other one said Criar first (plan Review Focus).
  const alreadyCreated =
    create.error instanceof ApiError && create.error.code === 'already_created';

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
          {t('followupPrompt.question', { title: followup.title })}
        </h2>
        <p className="modal__text">{t('followupPrompt.hint')}</p>
        {alreadyCreated && (
          <p className="notice" role="status">
            {t('chain.alreadyCreated')}
          </p>
        )}
        {create.isError && !alreadyCreated && (
          <p className="error-text" role="alert">
            {t('followupPrompt.failed', { message: create.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        {alreadyCreated ? (
          <button type="button" className="button" autoFocus onClick={onClose}>
            {t('dialog.close')}
          </button>
        ) : (
          <>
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
          </>
        )}
      </div>
    </dialog>
  );
}
