// Capacity remains visible in the charts dialog, including before the board has tasks: the same
// sprint balance as the Capacidade dialog (SprintBalance.tsx).
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { boardCapacityQuery, boardQuery } from '../queries.js';
import { canOnBoard } from '../permissions/can.js';
import { useOpenBoardSettings } from '../board-settings/BoardSettingsDialog.js';
import { CapacityDialog } from './CapacityDialog.js';
import { SprintBalancePlaceholder } from './CapacityPlaceholders.js';
import { SprintBalance } from './SprintBalance.js';

export function BoardCapacitySummary({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const board = useQuery(boardQuery(boardId));
  const [isShowingDetails, setIsShowingDetails] = useState(false);
  const openSettings = useOpenBoardSettings();
  if (!board.data) return null;
  return (
    <>
      <section className="capacity-summary" aria-label={t('capacity.title')}>
        <div className="capacity-summary__heading">
          <strong>{t('capacity.title')}</strong>
          <div className="capacity-summary__actions">
            {board.data.isSprint && (
              <button
                type="button"
                className="button button--outline"
                onClick={() => setIsShowingDetails(true)}
              >
                {t('capacity.view')}
              </button>
            )}
            {canOnBoard(board.data, 'boards.edit_settings') && (
              <button
                type="button"
                className="button button--outline"
                onClick={() => openSettings(boardId, 'general')}
              >
                {t('capacity.configure')}
              </button>
            )}
          </div>
        </div>
        {board.data.isSprint ? (
          <SprintAmounts boardId={boardId} />
        ) : (
          <p className="muted">{t('capacity.notEnabled')}</p>
        )}
      </section>
      {isShowingDetails && (
        <CapacityDialog boardId={boardId} onClose={() => setIsShowingDetails(false)} />
      )}
    </>
  );
}

function SprintAmounts({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const capacity = useQuery(boardCapacityQuery(boardId));
  if (capacity.isPending) return <SprintBalancePlaceholder />;
  if (capacity.isError)
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  if (!capacity.data.balance) return null;
  return <SprintBalance balance={capacity.data.balance} sprint={capacity.data} />;
}
