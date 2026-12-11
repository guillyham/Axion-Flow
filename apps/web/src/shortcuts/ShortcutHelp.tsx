// One keyboard-help modal for the account menu, rich-text toolbars and the ? key.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../components/useModal.js';
import { SHORTCUTS, matchesAppShortcut } from './shortcuts.js';

/** The typing shortcuts the help shows, in this order; each has an example in the i18n file. */
const FORMATTING_EXAMPLES = [
  'heading',
  'bold',
  'italic',
  'quote',
  'bulletList',
  'orderedList',
  'checklist',
] as const;

const OpenHelp = createContext<() => void>(() => undefined);

export function ShortcutHelpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Where focus was when the help opened, to go back there once it closes: the dialog leaves the
  // page before it closes, so the browser does not do it, and from the account menu the "?" that
  // opened it is gone with the menu (its beforeOpen leaves focus on the avatar).
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const show = useCallback(() => {
    returnFocusTo.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);
  // After the dialog is gone: while it is open, everything behind it is out of reach.
  useEffect(() => {
    if (open) return;
    returnFocusTo.current?.focus();
    returnFocusTo.current = null;
  }, [open]);
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !matchesAppShortcut(event, 'help')) return;
      event.preventDefault();
      show();
    };
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  }, [show]);
  return (
    <OpenHelp.Provider value={show}>
      {children}
      {open && <ShortcutHelpDialog onClose={() => setOpen(false)} />}
    </OpenHelp.Provider>
  );
}

export function ShortcutHelpButton({
  className = 'icon-button',
  preserveSelection = false,
  role,
  beforeOpen,
}: {
  className?: string;
  preserveSelection?: boolean;
  /** `menuitem` inside a menu (the account menu's name row). */
  role?: 'menuitem';
  /** Runs before the help opens: the account menu closes itself first. */
  beforeOpen?: () => void;
}) {
  const { t } = useTranslation();
  const show = useContext(OpenHelp);
  return (
    <button
      type="button"
      role={role}
      className={className}
      aria-label={t('shortcuts.open')}
      title={t('shortcuts.open')}
      aria-haspopup="dialog"
      onMouseDown={(event) => {
        if (preserveSelection) event.preventDefault();
      }}
      onClick={() => {
        beforeOpen?.();
        show();
      }}
    >
      ?
    </button>
  );
}

function ShortcutHelpDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const keyText = (key: string) => {
    if (key === 'Mod') return 'Ctrl/⌘';
    if (key === 'ArrowUp') return '↑';
    if (key === 'ArrowDown') return '↓';
    if (key === 'ArrowLeft') return '←';
    if (key === 'ArrowRight') return '→';
    if (key === 'Space') return t('shortcuts.space');
    if (key === 'Escape') return 'Esc';
    return key.length === 1 ? key.toUpperCase() : key;
  };
  return (
    <dialog
      ref={modal.ref}
      className="modal shortcut-help"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__header">
        <h2 className="modal__title" id={headingId}>
          {t('shortcuts.title')}
        </h2>
      </div>
      <div className="modal__body shortcut-help__body">
        <p>{t('shortcuts.hint')}</p>
        <section aria-label={t('shortcuts.formatting.title')}>
          <h3>{t('shortcuts.formatting.title')}</h3>
          <p>{t('shortcuts.formatting.hint')}</p>
          <table className="shortcut-help__table">
            <tbody>
              {FORMATTING_EXAMPLES.map((action) => (
                <tr key={action}>
                  <th scope="row">{t(`shortcuts.actions.${action}`)}</th>
                  <td>
                    <code>{t(`shortcuts.formatting.examples.${action}`)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{t('shortcuts.formatting.note')}</p>
        </section>
        {(['app', 'editor', 'navigation'] as const).map((group) => (
          <section key={group}>
            <h3>{t(`shortcuts.groups.${group}`)}</h3>
            <table className="shortcut-help__table">
              <tbody>
                {SHORTCUTS.filter((shortcut) => shortcut.group === group).map((shortcut) => (
                  <tr key={shortcut.id}>
                    <th scope="row">{t(`shortcuts.actions.${shortcut.id}`)}</th>
                    <td>
                      {shortcut.bindings.map((binding) => (
                        <span className="shortcut-help__binding" key={binding}>
                          {binding.split('-').map((key, index) => (
                            <span key={`${key}-${index}`}>
                              {index > 0 && ' + '}
                              <kbd>{keyText(key)}</kbd>
                            </span>
                          ))}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <div className="modal__footer">
        <button className="button" type="button" onClick={onClose}>
          {t('dialog.close')}
        </button>
      </div>
    </dialog>
  );
}
