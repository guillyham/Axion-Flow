// Top bar of every signed-in screen, as the Fluxo prototype draws it (blk-dark.html, l-dark.html):
// Quadros, Empresa ▾, Equipes and Eu on the left; "Buscar em tudo" in the middle; "Nova tarefa" (on
// the board last opened), the notifications bell, the theme button and the account menu on the
// right; under it the tab strip (board tab and task tabs) with the board's tools. Parts with no
// backend yet read their data from pending/top-bar.ts. The live connection shows only when lost.
// The gear beside the bell opens the company's Configurações, for people whose profile has one of
// its tabs' switches. The clock after it opens Tarefas recentes (recent/RecentTasksButton.tsx).
// The account menu opens Meu perfil and Reportar problema for everyone (apps/web/src/profile/,
// apps/web/src/errors/); Configurações left it for the gear (user request 2026-11-29). The theme
// button and "?" (keyboard shortcuts) sit at the end of the menu's name row, where the owner moved
// them from the bar to make room for the clock (2026-12-11). With "Abrir telas em abas" on, the
// screens the person opens join the strip as tabs too (screen-tabs/).
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api.js';
import { AssistantBubble } from '../assistant/AssistantBubble.js';
import { TopBarBrand } from '../brand/TopBarBrand.js';
import { ReportProblemDialog } from '../errors/ReportProblemDialog.js';
import { useLiveConnection } from '../live/LiveConnection.js';
import type { LiveStatus } from '../live/socket.js';
import { NotificationsBell } from '../notifications/NotificationsBell.js';
import { RecentTasksButton } from '../recent/RecentTasksButton.js';
import { useScreenTabRecorder } from '../screen-tabs/useScreenTabRecorder.js';
import { MyProfileDialog } from '../profile/MyProfileDialog.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';
import { canManageCompanySettings } from '../settings/permissions.js';
import { useSavedTheme, useTheme } from '../theme/theme.js';
import { BoardStripTools } from './BoardStripTools.js';
import { Gear, Moon, Plus, Sun } from './icons.js';
import { InitialAdminAlert } from './InitialAdminAlert.js';
import { BackupAlert } from './BackupAlert.js';
import { moveFocusWithArrows } from './PopoverMenu.js';
import { NewTaskLauncher } from './NewTaskLauncher.js';
import { PersonPhoto } from './PersonPhoto.js';
import { SearchEverything } from './SearchEverything.js';
import { TabStrip } from './TabStrip.js';
import { TopBarNav } from './TopBarNav.js';
import { useScreenPlacement } from './useScreenPlacement.js';
import { ShortcutHelpButton } from '../shortcuts/ShortcutHelp.js';

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

/** Whether the top bar says anything about the live connection: only once it is lost. */
export function isConnectionLost(status: LiveStatus): boolean {
  return status === 'reconnecting' || status === 'closed';
}

export function LiveIndicator({ status }: { status: LiveStatus }) {
  const { t } = useTranslation();
  return (
    <span className="live-status" data-status={status} role="status" aria-label={t('live.label')}>
      <span className="live-status__dot" aria-hidden="true" />
      {t(`live.${status}`)}
    </span>
  );
}

export function ThemeButton({ role }: { role?: 'menuitem' } = {}) {
  const { t } = useTranslation();
  const { theme, toggle } = useTheme();
  // The label says what a click does, so it changes with the theme (no aria-pressed).
  const label = t(theme === 'light' ? 'theme.toDark' : 'theme.toLight');
  return (
    <button
      type="button"
      role={role}
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={toggle}
    >
      {theme === 'light' ? <Moon /> : <Sun />}
    </button>
  );
}

/** The company's Configurações, as a gear beside the bell: only for people who get a tab. */
export function CompanySettingsButton({ me }: { me: Me }) {
  const { t } = useTranslation();
  const openCompanySettings = useOpenCompanySettings();
  if (!canManageCompanySettings(me)) return null;
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={t('nav.settings')}
      title={t('nav.settings')}
      aria-haspopup="dialog"
      onClick={() => openCompanySettings()}
    >
      <Gear />
    </button>
  );
}

type AccountDialog = 'profile' | 'reportProblem' | null;

function AccountMenu({ me }: { me: Me }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<AccountDialog>(null);
  const root = useRef<HTMLDivElement>(null);
  const avatar = useRef<HTMLButtonElement>(null);
  const menu = useScreenPlacement(open, avatar);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const logout = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    await navigate({ to: '/login' });
  };

  // The menu goes away, so focus moves to the avatar first: closing the dialog puts it back there.
  const openDialog = (which: Exclude<AccountDialog, null>) => {
    setOpen(false);
    avatar.current?.focus();
    setDialog(which);
  };
  const closeDialog = () => {
    setDialog(null);
    avatar.current?.focus();
  };

  return (
    <div
      className="account"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <button
        ref={avatar}
        type="button"
        className="avatar"
        aria-label={t('nav.account')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <PersonPhoto url={me.photoUrl} fallback={initials(me.name)} />
      </button>
      {open && (
        <div
          className="menu"
          role="menu"
          aria-label={t('nav.account')}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          <div className="menu__header menu__header--with-tools">
            <div className="menu__who">
              <div className="menu__name" title={me.name}>
                {me.name}
              </div>
              <div className="menu__sub" title={me.username}>
                {me.username}
              </div>
            </div>
            {/* The theme changes with the menu still open, so the person sees it change; "?"
                closes the menu and opens its window, with focus on the avatar to come back to. */}
            <div className="menu__tools">
              <ThemeButton role="menuitem" />
              <ShortcutHelpButton
                role="menuitem"
                beforeOpen={() => {
                  setOpen(false);
                  avatar.current?.focus();
                }}
              />
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            aria-haspopup="dialog"
            onClick={() => openDialog('profile')}
            autoFocus
          >
            {t('nav.myProfile')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            aria-haspopup="dialog"
            onClick={() => openDialog('reportProblem')}
          >
            {t('nav.reportProblem')}
          </button>
          <button type="button" role="menuitem" className="menu__item" onClick={logout}>
            {t('nav.logout')}
          </button>
        </div>
      )}
      {dialog === 'profile' && <MyProfileDialog onClose={closeDialog} />}
      {dialog === 'reportProblem' && <ReportProblemDialog onClose={closeDialog} />}
    </div>
  );
}

export function AppShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t } = useTranslation();
  const { status: live } = useLiveConnection();
  useSavedTheme();
  useScreenTabRecorder();
  return (
    // data-live: the connection's state for tests (the bar shows it only once it is lost).
    <div className="shell" data-live={live}>
      <header className="topbar">
        <div className="topbar__row">
          <TopBarBrand />
          <TopBarNav />
          <SearchEverything />
          <div className="topbar__end">
            {isConnectionLost(live) && <LiveIndicator status={live} />}
            <InitialAdminAlert me={me} />
            <BackupAlert me={me} />
            <NewTaskLauncher className="button topbar__new-task">
              <Plus />
              <span className="topbar__new-task-text">{t('task.new')}</span>
            </NewTaskLauncher>
            <NotificationsBell />
            <CompanySettingsButton me={me} />
            <RecentTasksButton />
            <AccountMenu me={me} />
          </div>
        </div>
        <div className="tabbar">
          <TabStrip />
          <BoardStripTools />
        </div>
      </header>
      {children}
      <AssistantBubble userId={me.id} />
    </div>
  );
}
