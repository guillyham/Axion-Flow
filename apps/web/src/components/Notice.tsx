// A short notice at the bottom of the screen that says something worked ("Tarefa #N
// criada") and can offer to open the task, then hides itself after a few seconds. It lives once,
// above every signed-in screen (router.tsx): `NoticeProvider` shows it, `useShowNotice()` asks for
// it. The person stays where they were; the notice never takes the focus.
//
// It waits while the mouse or the focus is on it, so a person reaching for Abrir does not see it
// vanish under the pointer (WCAG 2.2.1, timing adjustable).
import { Link } from '@tanstack/react-router';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** How long a notice stays up once nothing holds it. */
export const NOTICE_SHOWN_MS = 6000;

export type Notice = {
  message: string;
  /** The task that Abrir opens in its tab; no Abrir without one. */
  taskNumber?: number;
};

type ShowNotice = (notice: Notice) => void;

const ShowContext = createContext<ShowNotice>(() => undefined);

/** Shows a notice; a newer one replaces the one on screen. */
export function useShowNotice(): ShowNotice {
  return useContext(ShowContext);
}

/** One notice at a time, keyed so a new one restarts its own countdown. */
type Shown = Notice & { id: number };

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const show = useCallback<ShowNotice>((notice) => {
    setShown((current) => ({ ...notice, id: (current?.id ?? 0) + 1 }));
  }, []);
  const hide = useCallback(() => setShown(null), []);
  return (
    <ShowContext.Provider value={show}>
      {children}
      {/* Always in the page, so screen readers hear what appears in it. */}
      <div className="notice-toast__region" role="status">
        {shown && <NoticeToast key={shown.id} notice={shown} onHide={hide} />}
      </div>
    </ShowContext.Provider>
  );
}

function NoticeToast({ notice, onHide }: { notice: Notice; onHide: () => void }) {
  const { t } = useTranslation();
  const [isHeld, setHeld] = useState(false);

  useEffect(() => {
    if (isHeld) return;
    const timer = setTimeout(onHide, NOTICE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [isHeld, onHide]);

  return (
    <div
      className="notice-toast"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="notice-toast__message">{notice.message}</span>
      {notice.taskNumber !== undefined && (
        <Link
          to="/tasks/$number"
          params={{ number: String(notice.taskNumber) }}
          className="notice-toast__action"
          onClick={onHide}
        >
          {t('notice.open')}
        </Link>
      )}
    </div>
  );
}
