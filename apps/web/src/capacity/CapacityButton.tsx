// The board's Capacidade tool; non-sprint boards make no capacity request.
// Equipes opens a person's capacity from PersonCapacityBar.tsx.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { boardQuery } from '../queries.js';
import { CapacityDialog } from './CapacityDialog.js';
export function BoardCapacityButton({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const board = useQuery(boardQuery(boardId));
  if (!board.data?.isSprint) return null;
  return (
    <>
      <button
        className="strip-tool capacity-tool"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('capacity.title')}
      </button>
      {open && <CapacityDialog boardId={boardId} onClose={() => setOpen(false)} />}
    </>
  );
}
