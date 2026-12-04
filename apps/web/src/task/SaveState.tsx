// "Salvo há 3 segundos" at the right of the task's meta line (task.dc.html): changes save by
// themselves (the description too, while typing), so this says they did. "Salvando…" while a change
// is on its way. It counts from the task's last save, whoever made it, and ticks on its own.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { savedAgo } from './when.js';

const TICK_MS = 5000;

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function SaveState({ updatedAt, isSaving }: { updatedAt: string; isSaving: boolean }) {
  const { t } = useTranslation();
  const now = useNow();
  const text = isSaving
    ? t('taskScreen.saving')
    : t('taskScreen.saved', { ago: savedAgo(updatedAt, now) });
  // Not a live region: a screen reader would read the clock out every few seconds.
  return <span className="task-screen__saved">{text}</span>;
}
