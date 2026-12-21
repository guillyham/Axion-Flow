// The top bar's sections on the left, as the Fluxo prototype draws them (board.dc.html, l-dark.html):
// Quadros, Empresa ▾ (a menu of the company-wide sections), Equipes and Eu. The section of the
// current screen reads as current. Empresa only lists sections whose screen the person may open;
// Configurações is accessed through the separate top-bar gear. With "Abrir telas em abas" on, a
// section whose screen is open as a tab goes to that tab, where the screen was last (screen-tabs/).
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { empresaSectionPath, empresaSectionsFor, type EmpresaSection } from '../pending/top-bar.js';
import { useMay } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { screenTabAddress } from '../screen-tabs/screenTabAddresses.js';
import { ChevronDown } from './icons.js';
import { moveFocusWithArrows } from './PopoverMenu.js';
import { useDismiss } from './useDismiss.js';
import { useScreenPlacement } from './useScreenPlacement.js';

type Section = 'boards' | 'empresa' | 'teams' | 'me' | null;

/** The addresses of Empresa's screens. */
const EMPRESA_PATHS = ['/projetos', '/tarefas', '/clientes', '/relatorios', '/empresa/api'];

/** Which section the URL belongs to: the boards and the task tabs are Quadros. */
export function currentSection(pathname: string): Section {
  if (pathname.startsWith('/boards') || pathname.startsWith('/tasks')) return 'boards';
  if (pathname.startsWith('/equipes') || pathname.startsWith('/pessoas/')) return 'teams';
  if (EMPRESA_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))) {
    return 'empresa';
  }
  if (pathname === '/eu' || pathname.startsWith('/eu/')) return 'me';
  return null;
}

function linkClass(current: boolean): string {
  return current ? 'topbar__link topbar__link--current' : 'topbar__link';
}

/**
 * The link to a section's screen at `path`: the address its screen tab was last at, when screen
 * tabs are on and that screen is one, else `path`. A plain click moves inside the app, reading the
 * address again at the click (the screen's filters may have changed since the bar drew); any other
 * click is the browser's (a new tab, a new window).
 */
function useSectionLink() {
  const router = useRouter();
  const { preferences } = usePreferences();
  const addressOf = (path: string) => {
    const isOpenAsTab = preferences.openScreensInTabs && preferences.screenTabs.includes(path);
    return isOpenAsTab ? screenTabAddress(path) : path;
  };
  return (path: string) => ({
    href: addressOf(path),
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      const plainClick = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey;
      if (!plainClick) return;
      event.preventDefault();
      router.history.push(addressOf(path));
    },
  });
}

function EmpresaItem({ section, onChosen }: { section: EmpresaSection; onChosen: () => void }) {
  const { t } = useTranslation();
  const sectionLink = useSectionLink();
  const path = empresaSectionPath(section);
  const label = t(`nav.empresa.${section}`);
  if (path === null) return null;
  const link = sectionLink(path);
  return (
    <a
      role="menuitem"
      className="menu__item"
      href={link.href}
      onClick={(event) => {
        onChosen();
        link.onClick(event);
      }}
    >
      {label}
    </a>
  );
}

function EmpresaMenu({ isCurrent }: { isCurrent: boolean }) {
  const { t } = useTranslation();
  const sections = empresaSectionsFor(useMay());
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // Fixed to the screen and over the top bar's second row, where a narrow window wraps the search.
  const { list: menu, placement } = useScreenPlacement(open, button, { alignment: 'start' });
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);
  // The open menu takes the focus on its first item, so the arrows work at once. Not React's
  // autoFocus: it only focuses form controls, and Projetos became a link with its screen
  // (top-bar-sections.spec.ts caught the menu opening with nothing focused).
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  return (
    <div className="empresa" ref={root}>
      <button
        ref={button}
        type="button"
        className={`${linkClass(isCurrent)} empresa__button`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'empresa-menu' : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {t('nav.empresa.label')}
        <ChevronDown />
      </button>
      {open && (
        <div
          ref={menu}
          id="empresa-menu"
          className="menu empresa__menu"
          style={placement}
          role="menu"
          aria-label={t('nav.empresa.label')}
          onKeyDown={moveFocusWithArrows}
        >
          {sections.map((section) => (
            <EmpresaItem key={section} section={section} onChosen={() => setOpen(false)} />
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBarNav() {
  const { t } = useTranslation();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const section = currentSection(pathname);
  const sectionLink = useSectionLink();
  return (
    <nav className="topbar__nav" aria-label={t('nav.main')}>
      <a
        {...sectionLink('/boards')}
        className={linkClass(section === 'boards')}
        aria-current={section === 'boards' ? 'page' : undefined}
      >
        {t('nav.boards')}
      </a>
      <EmpresaMenu isCurrent={section === 'empresa'} />
      <a
        {...sectionLink('/equipes')}
        className={linkClass(section === 'teams')}
        aria-current={section === 'teams' ? 'page' : undefined}
      >
        {t('nav.teams')}
      </a>
      <a
        {...sectionLink('/eu')}
        className={linkClass(section === 'me')}
        aria-current={section === 'me' ? 'page' : undefined}
      >
        {t('nav.me')}
      </a>
    </nav>
  );
}
