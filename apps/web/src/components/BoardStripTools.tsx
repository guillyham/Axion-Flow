// The board's tools at the right of the tab strip, shown while the board tab is open
// (blk-dark.html): the ⚠ alerts, "Gráficos do sprint", "Personalizar
// cards" and, for whoever may use some tab of its settings (`boardSettingsTabs`), the settings
// button (Configurações do quadro, opening on Automações as the gear always did).
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { boardSettingsTabs } from '../board-settings/boardSettingsRules.js';
import { useOpenBoardSettings } from '../board-settings/BoardSettingsDialog.js';
import { usePreferences } from '../preferences.js';
import { boardQuery } from '../queries.js';
import { BoardAlertsButton } from './BoardAlertsButton.js';
import { CardFieldsPanel } from './CardFieldsPanel.js';
import { BarChart, CardLines, Gear } from './icons.js';
import { SprintChartsDialog } from './SprintChartsDialog.js';
import { activeTab } from './TabStrip.js';
import { BoardCapacityButton } from '../capacity/CapacityButton.js';

/** A button that opens a modal and gets focus back when the modal closes. */
function useDialogButton() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The modal leaves the page first: while it is open, everything under it is inert.
  const close = () => {
    flushSync(() => setOpen(false));
    button.current?.focus();
  };
  return { open, button, show: () => setOpen(true), close };
}

function SprintChartsButton({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const dialog = useDialogButton();
  return (
    <>
      <button
        ref={dialog.button}
        type="button"
        className="strip-tool"
        aria-label={t('sprintCharts.title')}
        title={t('sprintCharts.title')}
        aria-haspopup="dialog"
        onClick={dialog.show}
      >
        <BarChart />
      </button>
      {dialog.open && <SprintChartsDialog boardId={boardId} onClose={dialog.close} />}
    </>
  );
}

function CardFieldsButton({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const dialog = useDialogButton();
  return (
    <>
      <button
        ref={dialog.button}
        type="button"
        className="strip-tool"
        aria-label={t('cardFields.title')}
        title={t('cardFields.title')}
        aria-haspopup="dialog"
        aria-expanded={dialog.open}
        onClick={dialog.show}
      >
        <CardLines />
      </button>
      {dialog.open && <CardFieldsPanel boardId={boardId} onClose={dialog.close} />}
    </>
  );
}

/** Opens the board's Configurações over it (a modal: the person stays where they are). */
function SettingsButton({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const openSettings = useOpenBoardSettings();
  const board = useQuery(boardQuery(boardId));
  if (!board.data || boardSettingsTabs(board.data).length === 0) return null;
  return (
    <button
      type="button"
      className="strip-tool"
      aria-label={t('board.settings')}
      title={t('board.settings')}
      aria-haspopup="dialog"
      onClick={() => openSettings(boardId, 'automations')}
    >
      <Gear />
    </button>
  );
}

export function BoardStripTools() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { preferences } = usePreferences();
  const { boardId } = preferences;
  if (boardId === null || activeTab(pathname).board !== boardId) return null;
  return (
    <div className="strip-tools">
      <BoardAlertsButton boardId={boardId} />
      <SprintChartsButton boardId={boardId} />
      <BoardCapacityButton boardId={boardId} />
      <CardFieldsButton boardId={boardId} />
      <SettingsButton boardId={boardId} />
    </div>
  );
}
