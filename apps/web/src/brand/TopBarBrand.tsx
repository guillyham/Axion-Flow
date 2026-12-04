// The Axion Flow mark at the left end of the top bar, before the sections. It is the history
// assistant's dock (user request 2026-12-03): a click opens the assistant, whose bubble flies out
// of the mark, and closing it flies the bubble back in. Quadros stays the first section beside it.
import { useTranslation } from 'react-i18next';
import { useAssistant } from '../assistant/AssistantProvider.js';
import { LogoMark } from './Logo.js';

export function TopBarBrand() {
  const { t } = useTranslation();
  const { dock, isOpen, setOpen } = useAssistant();
  return (
    <button
      ref={dock}
      type="button"
      className={`topbar__brand${isOpen ? ' topbar__brand--away' : ''}`}
      aria-label={t('assistant.dock')}
      aria-expanded={isOpen}
      aria-haspopup="dialog"
      onClick={() => setOpen(!isOpen)}
    >
      <LogoMark className="topbar__brand-mark" />
    </button>
  );
}
