// The strip's count button and its list of every open tab (TabStrip.tsx): it shows only while the
// tabs no longer fit, the prototype's ‹ › scroll buttons being left out by the user's choice. The
// screen tabs, when the person has them (screen-tabs/), are listed first, as on the strip.
import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenTabsListItem } from '../screen-tabs/ScreenTab.js';
import type { ScreenTab } from '../screen-tabs/screenTabs.js';
import { Close, OpenWindow } from './icons.js';
import { TabLabel } from './TaskTabLabel.js';
import { useDismiss } from './useDismiss.js';
import { useScreenPlacement } from './useScreenPlacement.js';

/**
 * The count button and its list of every tab. The button shows only while the tabs overflow; an
 * open list stays until it is closed, even if closing tabs from it makes the rest fit.
 */
export function AllTabsMenu({
  overflows,
  tabs,
  current,
  screenTabs,
  currentScreen,
  boardId,
  onClose,
  onCloseScreen,
  onCloseAll,
}: {
  overflows: boolean;
  tabs: readonly number[];
  current: number | null;
  screenTabs: readonly ScreenTab[];
  currentScreen: string | null;
  boardId: string | null;
  onClose: (number: number) => void;
  onCloseScreen: (path: string) => void;
  onCloseAll: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);
  const panel = useScreenPlacement(open, button);
  const count = screenTabs.length + tabs.length;
  const label = t('tabs.all', { count });

  if (!overflows && !open) return null;
  return (
    <div className="tabs-all" ref={root}>
      <button
        ref={button}
        type="button"
        className="tabs-all__pill"
        aria-label={label}
        title={t('tabs.allTitle')}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {count}
      </button>
      {open && (
        <div
          className="menu tabs-all__menu"
          role="group"
          aria-label={t('tabs.allTitle')}
          ref={panel.list}
          style={panel.placement}
        >
          {screenTabs.length > 0 && (
            <ScreenTabsList
              tabs={screenTabs}
              current={currentScreen}
              onChosen={() => setOpen(false)}
              onClose={onCloseScreen}
            />
          )}
          {tabs.length > 0 && (
            <>
              <div className="tabs-all__header">
                <span>{t('tabs.openCount', { count: tabs.length })}</span>
                <button
                  type="button"
                  className="tabs-all__close-all"
                  onClick={() => {
                    setOpen(false);
                    onCloseAll();
                  }}
                >
                  {t('tabs.closeAll')}
                </button>
              </div>
              <ul className="tabs-all__list">
                {tabs.map((number) => (
                  <li key={number} className="tabs-all__item">
                    <Link
                      to="/tasks/$number"
                      params={{ number: String(number) }}
                      ignoreBlocker
                      className="menu__item tabs-all__link"
                      aria-current={number === current ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                    >
                      <TabLabel number={number} inList />
                    </Link>
                    {/* The task window opens over the board (?task=n), so it needs a board. */}
                    {boardId && (
                      <button
                        type="button"
                        className="task-tab__close"
                        aria-label={t('tabs.openWindow', { number })}
                        title={t('taskWindow.open')}
                        onClick={() => {
                          setOpen(false);
                          void navigate({
                            to: '/boards/$boardId',
                            params: { boardId },
                            search: { task: number },
                          });
                        }}
                      >
                        <OpenWindow size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="task-tab__close"
                      aria-label={t('tabs.close', { number })}
                      title={t('tabs.closeOne')}
                      onClick={() => onClose(number)}
                    >
                      <Close />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The screen tabs in the list of every tab: each goes to its screen, or closes. */
function ScreenTabsList({
  tabs,
  current,
  onChosen,
  onClose,
}: {
  tabs: readonly ScreenTab[];
  current: string | null;
  onChosen: () => void;
  onClose: (path: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="tabs-all__header">
        <span>{t('tabs.screensOpen', { count: tabs.length })}</span>
      </div>
      <ul className="tabs-all__list">
        {tabs.map((tab) => (
          <ScreenTabsListItem
            key={tab.path}
            tab={tab}
            current={tab.path === current}
            onChosen={onChosen}
            onClose={onClose}
          />
        ))}
      </ul>
    </>
  );
}
