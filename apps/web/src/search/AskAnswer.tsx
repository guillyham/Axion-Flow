// The answer itself: sentences quoted word for word from the matching tasks' descriptions and
// people's comments, each followed by the task it comes from. Nothing here is generated text.
import type { AskAnswerSentence, AskResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Highlighted } from './Highlighted.js';

function Citation({ sentence }: { sentence: AskAnswerSentence }) {
  const { t } = useTranslation();
  return (
    <span className="ask-answer__source">
      <Link to="/tasks/$number" params={{ number: String(sentence.taskNumber) }}>
        #{sentence.taskNumber}
      </Link>
      {sentence.commentAuthorName && (
        <> · {t('ask.commentBy', { name: sentence.commentAuthorName })}</>
      )}
    </span>
  );
}

export function AskAnswer({ response }: { response: AskResponse }) {
  const { t } = useTranslation();
  if (!response.answerSentences.length) return null;
  return (
    <ul className="ask-answer" aria-label={t('ask.answer')}>
      {response.answerSentences.map((sentence) => (
        <li key={`${sentence.taskNumber}-${sentence.text}`}>
          <q>
            <Highlighted text={sentence.text} words={response.words} />
          </q>{' '}
          <Citation sentence={sentence} />
        </li>
      ))}
    </ul>
  );
}
