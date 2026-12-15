// Configurações do quadro: one modal for everything about a board (owner choice B3, 2026-12-03:
// "no need to keep 2 things"). Tabs Geral (name, sprint, then teams and people, in sections; the
// owner merged the former Acesso tab into it, 2026-12-03) and Automações (chain and column rules),
// each shown only to who may change it (boardSettingsRules.ts). It replaced three dialogs:
// Quadros › ⋯ › Acesso, ⋯ › Datas do sprint, and the board's Automações.
//
// It keeps one size whichever tab shows (the large standard frame, board-settings.css), so
// switching tabs never moves or resizes it; each tab's body scrolls between the fixed header and
// its footer.
//
// It opens from the board card's ⋯ › Configurações and the sprint capacity's Configurar (on
// Geral), and from the gear on the board's tab strip and the new-task form (on Automações, where
// they always opened). Like every settings screen it is a modal over the current screen (user
// rule 2026-11-28), so it lives once, above every screen: `BoardSettingsProvider` shows it and
// `useOpenBoardSettings()` opens it. It has no URL: it can open over a task tab, whose URL belongs
// to the task.
//
// The tabs stay mounted, so a change typed in one survives a look at another. Closing with
// unsaved Geral or rule changes asks first.
import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useId,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { BoardDetailResponse } from '@rr/shared';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { ApiError } from '../api.js';
import { DiscardRulesDialog } from '../automations/DiscardRulesDialog.js';
import { Close } from '../components/icons.js';
import { lazyPart } from '../components/lazyPart.js';
import { TabList } from '../components/TabList.js';
import { useModal } from '../components/useModal.js';
import { boardQuery } from '../queries.js';
import { boardSettingsTabs, firstTab, type BoardSettingsTab } from './boardSettingsRules.js';

// The two tabs load the first time the dialog opens (components/lazyPart.ts): Automações is the
// biggest editor in the app, and both are for the few who set boards up.
const GeneralPanel = lazyPart(() => import('./GeneralPanel.js'), 'GeneralPanel');
const AutomationsPanel = lazyPart(
  () => import('../automations/AutomationsPanel.js'),
  'AutomationsPanel',
);

type OpenBoardSettings = (boardId: string, tab: BoardSettingsTab) => void;

const OpenContext = createContext<OpenBoardSettings>(() => undefined);

/** Opens a board's Configurações over the current screen, on the given tab. */
export function useOpenBoardSettings(): OpenBoardSettings {
  return useContext(OpenContext);
}

export function BoardSettingsProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<{ boardId: string; tab: BoardSettingsTab } | null>(null);
  const open = useCallback<OpenBoardSettings>((boardId, tab) => setOpened({ boardId, tab }), []);
  return (
    <OpenContext.Provider value={open}>
      {children}
      {opened !== null && (
        <BoardSettingsDialog
          key={opened.boardId}
          boardId={opened.boardId}
          askedTab={opened.tab}
          onClose={() => setOpened(null)}
        />
      )}
    </OpenContext.Provider>
  );
}

/** What is typed but not saved, per tab that keeps a draft. */
type Unsaved = { general: boolean; automations: boolean };

function BoardSettingsDialog({
  boardId,
  askedTab,
  onClose,
}: {
  boardId: string;
  askedTab: BoardSettingsTab;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const board = useQuery(boardQuery(boardId));
  const [unsaved, setUnsaved] = useState<Unsaved>({ general: false, automations: false });
  const [isAskingToDiscard, setIsAskingToDiscard] = useState(false);

  const requestClose = () => {
    if (unsaved.general || unsaved.automations) setIsAskingToDiscard(true);
    else onClose();
  };
  const modal = useModal(requestClose, { asksAboutUnsaved: true });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--board-settings board-settings"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="automations__header">
        <h2 className="automations__title" id={headingId}>
          {t('boardSettings.title')}
        </h2>
        {board.data && <span className="automations__sub">{board.data.name}</span>}
        <button
          type="button"
          className="icon-button automations__close"
          aria-label={t('dialog.close')}
          title={t('dialog.close')}
          onClick={requestClose}
        >
          <Close />
        </button>
      </div>
      <Content
        board={board.data}
        error={board.error}
        askedTab={askedTab}
        onUnsavedChange={setUnsaved}
      />
      {isAskingToDiscard && (
        <DiscardRulesDialog
          question={unsaved.automations ? undefined : t('boardSettings.discard.question')}
          explanation={unsaved.automations ? undefined : t('boardSettings.discard.explanation')}
          onKeepEditing={() => setIsAskingToDiscard(false)}
          onDiscard={onClose}
        />
      )}
    </dialog>
  );
}

function Content({
  board,
  error,
  askedTab,
  onUnsavedChange,
}: {
  board: BoardDetailResponse | undefined;
  error: Error | null;
  askedTab: BoardSettingsTab;
  onUnsavedChange: (change: (unsaved: Unsaved) => Unsaved) => void;
}) {
  const { t } = useTranslation();
  let message: ReactNode = null;
  if (error instanceof ApiError && error.status === 404) {
    message = <p className="notice">{t('board.notFound')}</p>;
  } else if (error) {
    message = (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  } else if (!board) {
    message = <LoadingPlaceholder />;
  } else if (boardSettingsTabs(board).length === 0) {
    message = <p className="automations__notice">{t('boardSettings.adminsOnly')}</p>;
  }
  if (message !== null || !board) return <div className="board-settings__body">{message}</div>;

  return <SettingsTabs board={board} askedTab={askedTab} onUnsavedChange={onUnsavedChange} />;
}

function SettingsTabs({
  board,
  askedTab,
  onUnsavedChange,
}: {
  board: BoardDetailResponse;
  askedTab: BoardSettingsTab;
  onUnsavedChange: (change: (unsaved: Unsaved) => Unsaved) => void;
}) {
  const { t } = useTranslation();
  const tabs = boardSettingsTabs(board);
  const [tab, setTab] = useState(() => firstTab(tabs, askedTab)!);
  const idBase = useId();
  const tabId = (which: BoardSettingsTab) => `${idBase}-tab-${which}`;
  const panelId = (which: BoardSettingsTab) => `${idBase}-panel-${which}`;
  const onGeneralUnsaved = useCallback(
    (general: boolean) => onUnsavedChange((unsaved) => ({ ...unsaved, general })),
    [onUnsavedChange],
  );
  const onRulesUnsaved = useCallback(
    (automations: boolean) => onUnsavedChange((unsaved) => ({ ...unsaved, automations })),
    [onUnsavedChange],
  );

  const panel = (which: BoardSettingsTab, content: ReactNode) => (
    <div
      role="tabpanel"
      id={panelId(which)}
      aria-labelledby={tabId(which)}
      className="board-settings__panel"
      hidden={tab !== which}
    >
      <Suspense fallback={<LoadingPlaceholder />}>{content}</Suspense>
    </div>
  );

  return (
    <>
      <TabList
        tabs={tabs}
        current={tab}
        onChange={setTab}
        label={t('boardSettings.tabsLabel')}
        labelOf={(which) => t(`boardSettings.tabs.${which}`)}
        tabId={tabId}
        panelId={panelId}
        className="board-settings__tabs"
        tabClassName="automations__tab"
      />
      {tabs.includes('general') &&
        panel('general', <GeneralPanel board={board} onUnsavedChange={onGeneralUnsaved} />)}
      {tabs.includes('automations') &&
        panel(
          'automations',
          <div className="board-settings__body">
            <AutomationsPanel board={board} onUnsavedRulesChange={onRulesUnsaved} />
          </div>,
        )}
    </>
  );
}
