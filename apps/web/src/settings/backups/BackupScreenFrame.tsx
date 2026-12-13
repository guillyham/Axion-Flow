// The frame of what opens in place of Configurações › Backup (owner rule: settings open as modals,
// items inside them in place with a back button, never a modal over the panel): "← Voltar" on top,
// the page's title with its "?" hint, then the page. Esc goes back too, without closing the panel.
// Used by Este servidor, a destination's settings (DestinationEditor.tsx) and the key step.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from '../../components/icons.js';
import { HelpButton } from '../SectionHeader.js';

export function BackupScreenFrame({
  title,
  help,
  onBack,
  action,
  children,
}: {
  title: string;
  /** What the page is for, behind its "?". */
  help: ReactNode;
  onBack: () => void;
  /** At the right of the title, like Remover. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);

  return (
    <section
      className="backup-screen"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        // The panel is a <dialog>: without this, the same Esc would close it too.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <header className="backup-screen__top">
        <button
          type="button"
          ref={back}
          className="backup-screen__back"
          aria-label={t('settings.backups.backLabel')}
          onClick={onBack}
        >
          <ChevronLeft />
          {t('settings.backups.back')}
        </button>
        <div className="backup-screen__heading">
          <h3 className="backup-screen__title" id={headingId}>
            {title}
          </h3>
          <HelpButton topic={title}>{help}</HelpButton>
          {action !== undefined && <div className="backup-screen__action">{action}</div>}
        </div>
      </header>
      {children}
    </section>
  );
}
