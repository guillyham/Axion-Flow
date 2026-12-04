// Where a history question is typed. Enter sends it; Shift+Enter starts a new line.
import { SEARCH_QUERY_MAX } from '@rr/shared';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from '../components/icons.js';

export function AskForm({ onAsk }: { onAsk: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    onAsk(text);
    setText('');
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  return (
    <form className="assistant-panel__form" onSubmit={onSubmit}>
      <textarea
        aria-label={t('assistant.question')}
        placeholder={t('assistant.placeholder')}
        rows={2}
        maxLength={SEARCH_QUERY_MAX}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="button" disabled={!text.trim()} aria-label={t('ask.send')}>
        <Send />
      </button>
    </form>
  );
}
