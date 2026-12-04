// One-click follow-ups under the latest list answer: "Só as entregues", "Só as abertas", "Mais
// recentes", "Quantas horas?". Each is asked as a new question, so it keeps the answer's topic the
// way a typed follow-up does (assistant/AssistantProvider.tsx). The button text is the question
// itself: the history assistant reads Portuguese questions (apps/api/src/search/question-scope.ts).
import type { AskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';

type FollowUp = 'delivered' | 'open' | 'recent' | 'hours';

/** The follow-ups that would change this answer: none repeats what it already did. */
function followUpsFor(response: AskResponse): FollowUp[] {
  const followUps: FollowUp[] = [];
  if (response.filters.status !== 'delivered') followUps.push('delivered');
  if (response.filters.status !== 'open') followUps.push('open');
  if (response.order !== 'recent') followUps.push('recent');
  if (response.measure === 'tasks') followUps.push('hours');
  return followUps;
}

export function AskFollowUps({
  response,
  onAsk,
}: {
  response: AskResponse;
  onAsk: (question: string) => void;
}) {
  const { t } = useTranslation();
  if (response.kind !== 'list' || response.matchCount < 2) return null;
  return (
    <div className="ask-follow-ups" role="group" aria-label={t('ask.followUp.label')}>
      {followUpsFor(response).map((followUp) => {
        const question = t(`ask.followUp.${followUp}`);
        return (
          <button
            key={followUp}
            type="button"
            className="ask-follow-ups__button"
            onClick={() => onAsk(question)}
          >
            {question}
          </button>
        );
      })}
    </div>
  );
}
