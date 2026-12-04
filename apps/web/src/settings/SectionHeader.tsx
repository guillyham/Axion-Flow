// The top of a Configurações section (user request 2026-11-29): its title, a small "?" beside it
// that shows what the section is for, and the section's own button on the right ("Adicionar …").
// The text used to sit above every list as a paragraph; behind the "?" it is there when wanted
// and out of the way otherwise. The "?" is a button (Tab reaches it, Enter or Space opens it);
// Esc or a click elsewhere closes the hint, and Esc there leaves the panel open.
import { useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDismiss } from '../components/useDismiss.js';

export function SectionHeader({
  title,
  help,
  action,
}: {
  title: string;
  /** What the section is for. */
  help: ReactNode;
  /** On the right, like the "Adicionar …" button. */
  action?: ReactNode;
}) {
  return (
    <div className="settings-section__header">
      <h3 className="settings-section__title">{title}</h3>
      <HelpButton topic={title}>{help}</HelpButton>
      {action !== undefined && <div className="settings-section__action">{action}</div>}
    </div>
  );
}

/** "?" that opens `children` in a popover under it; its name is "Ajuda: <topic>". */
export function HelpButton({ topic, children }: { topic: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const root = useDismiss(isOpen, (byKey) => {
    setIsOpen(false);
    if (byKey) button.current?.focus();
  });

  return (
    <div
      className="settings-help"
      ref={root}
      onKeyDown={(event) => {
        // The panel is a <dialog>: without this, the same Esc would close it too.
        if (event.key !== 'Escape' || !isOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        button.current?.focus();
      }}
    >
      <button
        type="button"
        ref={button}
        className="settings-help__button"
        aria-label={t('settings.helpOf', { topic })}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        title={t('settings.helpOf', { topic })}
        onClick={() => setIsOpen(!isOpen)}
      >
        ?
      </button>
      {isOpen && (
        <div
          className="settings-help__popover"
          id={popoverId}
          role="note"
          // Focusable, so a click on the text keeps focus here and Esc still finds this handler.
          tabIndex={-1}
          aria-label={t('settings.helpOf', { topic })}
        >
          {children}
        </div>
      )}
    </div>
  );
}
