// Configurações: the company-wide control panel (user request 2026-11-28), a modal over whatever
// screen the person is on, with a tab per list every board shares (Tipos, Projetos, Clientes, Tags,
// Equipes), Usuários (the company's people), Feriados, Motivos de justificativa, Perfis de
// permissão (apps/web/src/perfis/) and, for admins, E-mail (the SMTP gateway), Backup (settings/
// backups/), Importar (from another system), Erros (the error registry) and Log de atividades (what
// was done to the company), so the company has one settings panel. Settings open as modals, never
// as routes (user rule), so it has no URL and closing it leaves the person where they were. Each
// tab shows only for people whose profile has its switch (settings/permissions.ts); the top bar's
// gear offers the panel to whoever gets a tab, and the server refuses everyone else anyway.
//
// Like Automações, it lives once above every screen: `CompanySettingsProvider` shows it and
// `useOpenCompanySettings()` opens it. Laid out like profiles.dc.html: a left column headed
// "Configurações da empresa" lists the sections in their categories (settingsGroups.ts), and the
// chosen one fills the rest.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Close } from '../components/icons.js';
import { useModal } from '../components/useModal.js';
import { PermissionProfiles } from '../perfis/PermissionProfiles.js';
import { IntegrationsTab } from './IntegrationsTab.js';
import { ClientsTab } from './ClientsTab.js';
import { EmailTab } from './EmailTab.js';
import { ActivityLogTab } from './ActivityLogTab.js';
import { ErrorsTab } from './ErrorsTab.js';
import { BackupsTab } from './backups/BackupsTab.js';
import { ImportsTab } from './imports/ImportsTab.js';
import { ProjectsTab } from './ProjectsTab.js';
import { TagsTab } from './TagsTab.js';
import { TeamsTab } from './TeamsTab.js';
import { meQuery } from '../queries.js';
import { settingsTabsFor, type SettingsTab } from './permissions.js';
import { settingsGroupsFor } from './settingsGroups.js';
import { TypesTab } from './TypesTab.js';
import { UsersTab } from './UsersTab.js';
import { HolidaysSection } from './HolidaysSection.js';
import { JustificationReasonsTab } from './JustificationReasonsTab.js';

export type { SettingsTab };
type Tab = SettingsTab;

const TAB_CONTENT: Record<Tab, () => ReactNode> = {
  types: () => <TypesTab />,
  projects: () => <ProjectsTab />,
  clients: () => <ClientsTab />,
  tags: () => <TagsTab />,
  teams: () => <TeamsTab />,
  users: () => <UsersTab />,
  holidays: () => <HolidaysSection mayEdit />,
  justificationReasons: () => <JustificationReasonsTab />,
  profiles: () => <PermissionProfiles />,
  integrations: () => <IntegrationsTab />,
  email: () => <EmailTab />,
  backups: () => <BackupsTab />,
  imports: () => <ImportsTab />,
  errors: () => <ErrorsTab />,
  activity: () => <ActivityLogTab />,
};

/** Opens the panel, on `tab` (Tipos when not given). */
type OpenSettings = (tab?: Tab) => void;

const OpenContext = createContext<OpenSettings>(() => undefined);

/** Opens Configurações over the current screen. */
export function useOpenCompanySettings(): OpenSettings {
  return useContext(OpenContext);
}

export function CompanySettingsProvider({ children }: { children: ReactNode }) {
  const [openOn, setOpenOn] = useState<Tab | null>(null);
  const isOpen = openOn !== null;
  // The dialog unmounts as it closes, too late for the browser to put focus back itself, so the
  // control that opened it (the top bar's gear) gets it back here.
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const open = useCallback<OpenSettings>((tab = 'types') => {
    const focused = document.activeElement;
    returnFocusTo.current = focused instanceof HTMLElement ? focused : null;
    setOpenOn(tab);
  }, []);
  useEffect(() => {
    if (isOpen) return;
    returnFocusTo.current?.focus();
    returnFocusTo.current = null;
  }, [isOpen]);
  return (
    <OpenContext.Provider value={open}>
      {children}
      {openOn !== null && (
        <CompanySettingsDialog firstTab={openOn} onClose={() => setOpenOn(null)} />
      )}
    </OpenContext.Provider>
  );
}

function CompanySettingsDialog({ firstTab, onClose }: { firstTab: Tab; onClose: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  const modal = useModal(onClose);
  const me = useQuery(meQuery);
  const tabs = me.data ? settingsTabsFor(me.data) : [];
  const [chosen, setTab] = useState<Tab>(firstTab);
  // A tab asked for that the person does not get opens on their first one instead.
  const tab = tabs.includes(chosen) ? chosen : tabs[0];

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--settings"
      data-tab={tab}
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <nav className="settings__nav" aria-labelledby={headingId}>
        <div className="settings__header">
          <h2 className="settings__title" id={headingId}>
            {t('settings.title')}
          </h2>
        </div>
        {tab !== undefined && <SettingsTabs tabs={tabs} current={tab} onChange={setTab} />}
      </nav>
      {tab !== undefined && (
        <div
          className="settings__body"
          role="tabpanel"
          id={panelId(tab)}
          aria-labelledby={tabId(tab)}
        >
          {TAB_CONTENT[tab]()}
        </div>
      )}
      {/* Last in the dialog and placed in its top-right corner, as on the other modals (user
          request 2026-11-29); Esc closes it too (useModal). */}
      <button
        type="button"
        className="icon-button settings__close"
        aria-label={t('dialog.close')}
        title={t('dialog.close')}
        onClick={onClose}
      >
        <Close />
      </button>
    </dialog>
  );
}

const tabId = (tab: Tab) => `settings-tab-${tab}`;
const panelId = (tab: Tab) => `settings-panel-${tab}`;
const groupTitleId = (group: string) => `settings-group-${group}`;

/**
 * The sections the person's profile allows, one under the other in their categories (ARIA tabs,
 * vertical: the arrow keys, Home and End move between them across the categories and open them;
 * left and right work too). A category's heading describes its sections (aria-describedby).
 */
function SettingsTabs({
  tabs,
  current,
  onChange,
}: {
  tabs: readonly Tab[];
  current: Tab;
  onChange: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const buttons = useRef(new Map<Tab, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent) => {
    const index = tabs.indexOf(current);
    const targets: Record<string, number> = {
      ArrowDown: (index + 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      ArrowUp: (index - 1 + tabs.length) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = tabs[target]!;
    onChange(next);
    buttons.current.get(next)?.focus();
  };

  return (
    <div
      className="settings__tabs"
      role="tablist"
      aria-orientation="vertical"
      aria-label={t('settings.tabsLabel')}
    >
      {settingsGroupsFor(tabs).map((group) => (
        <div key={group.id} className="settings__group">
          <div className="settings__group-title" id={groupTitleId(group.id)}>
            {t(`settings.groups.${group.id}`)}
          </div>
          {group.tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={tabId(tab)}
              aria-controls={panelId(tab)}
              aria-selected={tab === current}
              aria-describedby={groupTitleId(group.id)}
              tabIndex={tab === current ? 0 : -1}
              className="settings__tab"
              ref={(element) => {
                if (element) buttons.current.set(tab, element);
              }}
              onClick={() => onChange(tab)}
              onKeyDown={onKeyDown}
            >
              {t(`settings.tabs.${tab}`)}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
