// A screen tab (screen-tabs/screenTabs.ts) as the strip draws it, beside the task tabs and with
// their look (TabStrip.tsx), and as a line in the list of every tab (components/AllTabsMenu.tsx):
// the screen's icon and name, the person's, project's, client's or report's name for a page of
// one thing. Clicking it goes back to the screen as it was left, filters and scroll
// (goToScreenTab.ts). A page that answers 404 (deleted, or no longer visible to the person) hides
// its tab and is noted as gone, so the next save of the list leaves it out.
import type { TabMiddleClickChoice } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api.js';
import {
  BarChart,
  Building,
  Checklist,
  Close,
  CodeBrackets,
  Folder,
  Grid,
  People,
  Person,
} from '../components/icons.js';
import { PlaceholderText } from '../components/LoadingPlaceholder.js';
import { middleClickHandlers } from '../components/tabMiddleClick.js';
import { clientQuery, projectQuery, userQuery } from '../queries.js';
import { customReportQuery } from '../reports/custom/queries.js';
import { goToScreenTab } from './goToScreenTab.js';
import { screenTabAddress } from './screenTabAddresses.js';
import {
  markScreenTabGone,
  type ScreenTab as ScreenTabData,
  type ScreenTabKind,
} from './screenTabs.js';

const ICONS: Record<ScreenTabKind, () => ReactNode> = {
  boardList: Grid,
  teams: People,
  person: Person,
  me: Person,
  projects: Folder,
  project: Folder,
  tasks: Checklist,
  clients: Building,
  client: Building,
  reports: BarChart,
  timesheet: BarChart,
  projectHours: BarChart,
  customReport: BarChart,
  apiWiki: CodeBrackets,
};

type ThingQuery = { data?: { name: string }; error: Error | null };

/** The query of the one thing a tab shows (a person, project, client or report), or null. */
function useThingQuery(tab: ScreenTabData): ThingQuery | null {
  const id = tab.id ?? '';
  const person = useQuery({ ...userQuery(id), enabled: tab.kind === 'person' });
  const project = useQuery({ ...projectQuery(id), enabled: tab.kind === 'project' });
  const client = useQuery({ ...clientQuery(id), enabled: tab.kind === 'client' });
  const report = useQuery({ ...customReportQuery(id), enabled: tab.kind === 'customReport' });
  if (tab.kind === 'person') return person;
  if (tab.kind === 'project') return project;
  if (tab.kind === 'client') return client;
  if (tab.kind === 'customReport') return report;
  return null;
}

/**
 * The name a tab shows: the screen's, or the thing's once loaded (null until then). `isGone` once
 * the thing answered 404.
 */
export function useScreenTabName(tab: ScreenTabData): { name: string | null; isGone: boolean } {
  const { t } = useTranslation();
  const thing = useThingQuery(tab);
  const isGone = thing?.error instanceof ApiError && thing.error.status === 404;
  useEffect(() => {
    if (isGone) markScreenTabGone(tab.path);
  }, [isGone, tab.path]);
  if (thing === null) return { name: t(`tabs.screens.${tab.kind}`), isGone: false };
  return { name: thing.data?.name ?? null, isGone };
}

function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * The link to a tab's screen, at the address it was last at. A plain click moves inside the app;
 * any other leaves it to the browser (a new browser tab, a new window).
 */
function ScreenTabLink({
  tab,
  name,
  current,
  className,
  onFollowed,
}: {
  tab: ScreenTabData;
  name: string | null;
  current: boolean;
  className: string;
  onFollowed?: () => void;
}) {
  const navigate = useNavigate();
  const Icon = ICONS[tab.kind];
  return (
    <a
      href={screenTabAddress(tab.path)}
      className={className}
      title={name ?? undefined}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onFollowed?.();
        // Read again at the click: the screen's filters may have changed since this drew.
        goToScreenTab(navigate, tab.path);
      }}
    >
      <span className="screen-tab__icon" aria-hidden="true">
        <Icon />
      </span>
      <span className="task-tab__title">{name ?? <PlaceholderText width="narrow" />}</span>
    </a>
  );
}

/** A screen tab on the strip. */
export function ScreenTab({
  tab,
  current,
  middleClick,
  onClose,
}: {
  tab: ScreenTabData;
  current: boolean;
  /** What a middle-button click on the tab does (Meu perfil). */
  middleClick: TabMiddleClickChoice;
  onClose: (path: string) => void;
}) {
  const { t } = useTranslation();
  const { name, isGone } = useScreenTabName(tab);
  if (isGone) return null;
  const classes = ['task-tab', 'screen-tab', current && 'task-tab--current'];
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      {...middleClickHandlers(middleClick, () => onClose(tab.path))}
    >
      <ScreenTabLink tab={tab} name={name} current={current} className="task-tab__link" />
      <button
        type="button"
        className="task-tab__close"
        aria-label={t('tabs.closeScreen', { name: name ?? '' })}
        title={t('tabs.closeScreen', { name: name ?? '' })}
        onClick={() => onClose(tab.path)}
      >
        <Close />
      </button>
    </div>
  );
}

/** A screen tab's line in the list of every tab (components/AllTabsMenu.tsx). */
export function ScreenTabsListItem({
  tab,
  current,
  onChosen,
  onClose,
}: {
  tab: ScreenTabData;
  current: boolean;
  onChosen: () => void;
  onClose: (path: string) => void;
}) {
  const { t } = useTranslation();
  const { name, isGone } = useScreenTabName(tab);
  if (isGone) return null;
  return (
    <li className="tabs-all__item">
      <ScreenTabLink
        tab={tab}
        name={name}
        current={current}
        className="menu__item tabs-all__link"
        onFollowed={onChosen}
      />
      <button
        type="button"
        className="task-tab__close"
        aria-label={t('tabs.closeScreen', { name: name ?? '' })}
        title={t('tabs.closeOne')}
        onClick={() => onClose(tab.path)}
      >
        <Close />
      </button>
    </li>
  );
}
