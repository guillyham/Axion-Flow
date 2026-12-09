// Compartilhar in the task's top row, beside "Copiar o link" (owner request 2026-12-09): the icon
// opens SharePanel under it; once the task is sent, "Compartilhada com …" shows for a moment.
// Guests get no button: they see no other people, so there is nobody to offer them.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShareIcon } from '../components/icons.js';
import { meQuery } from '../queries.js';
import { SharePanel } from './SharePanel.js';
import { usePopover } from './usePopover.js';

/** How long "Compartilhada com …" shows after a share. */
const DONE_MS = 2500;

export function ShareTaskButton({
  taskNumber,
  canOpenBoard,
}: {
  taskNumber: number;
  /** False for someone who sees the task only as its follower: they cannot add followers. */
  canOpenBoard: boolean;
}) {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const popover = usePopover();
  const [sharedWith, setSharedWith] = useState<string | null>(null);

  useEffect(() => {
    if (sharedWith === null) return;
    const timer = window.setTimeout(() => setSharedWith(null), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [sharedWith]);

  if (!me.data || me.data.role === 'guest') return null;
  return (
    <div className="task-share" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className="task-top-row__icon"
        aria-label={t('taskShare.open')}
        title={t('taskShare.open')}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => popover.setOpen(!popover.open)}
      >
        <ShareIcon />
      </button>
      {popover.open && (
        <SharePanel
          taskNumber={taskNumber}
          canOpenBoard={canOpenBoard}
          onShared={(names) => {
            popover.setOpen(false);
            setSharedWith(names);
          }}
        />
      )}
      {sharedWith !== null && (
        <p className="task-share__done" role="status">
          {t('taskShare.done', { names: sharedWith })}
        </p>
      )}
    </div>
  );
}
