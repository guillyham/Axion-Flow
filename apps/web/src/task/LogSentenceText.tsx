// A Registro sentence as the person reads it, in the list and in the tree: plain text, or, when
// the sentence names a task (a switch's "ao iniciar a #N"), that task drawn as a link.
import { Trans, useTranslation } from 'react-i18next';
import type { LogSentence } from './logSentences.js';
import { sentenceText, sentenceValues } from './logText.js';
import { LogTaskLink } from './LogTaskLink.js';

export function LogSentenceText({ sentence, name }: { sentence: LogSentence; name: string }) {
  const { t } = useTranslation();
  const { taskLink } = sentence;
  if (taskLink === undefined) return <>{sentenceText(t, sentence, name)}</>;
  return (
    <Trans
      t={t}
      i18nKey={`taskLog.what.${sentence.key}`}
      values={sentenceValues(t, sentence, name)}
      components={{ task: <LogTaskLink number={taskLink} /> }}
    />
  );
}
