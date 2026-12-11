// The top bar's sections on the left, as the Fluxo prototype draws them (board.dc.html, l-dark.html):
// Quadros, Empresa ▾ (a menu of the company-wide sections), Equipes and Eu. The section of the
// current screen reads as current. Empresa only lists sections whose screen the person may open;
// Configurações is accessed through the separate top-bar gear.
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { empresaSectionPath, empresaSectionsFor, type EmpresaSection } from '../pending/top-bar.js';
import { useMay } from '../permissions/can.js';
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
 * A link to a screen another part of the app adds (Eu, or an Empresa section once it exists):
 * it moves inside the app like any link, without a typed route here to point at.
 */
function useInAppNavigation() {
  const router = useRouter();
  return (event: MouseEvent<HTMLAnchorElement>) => {
    const plainClick = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey;
    if (!plainClick) return;
    event.preventDefault();
    router.history.push(event.currentTarget.getAttribute('href') ?? '/');
  };
}

function EmpresaItem({ section, onChosen }: { section: EmpresaSection; onChosen: () => void }) {
  const { t } = useTranslation();
  const navigate = useInAppNavigation();
  const path = empresaSectionPath(section);
  const label = t(`nav.empresa.${section}`);
  if (path === null) return null;
  return (
    <a
      role="menuitem"
      className="menu__item"
      href={path}
      onClick={(event) => {
        onChosen();
        navigate(event);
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
  const navigate = useInAppNavigation();
  return (
    <nav className="topbar__nav" aria-label={t('nav.main')}>
      <Link
        to="/boards"
        className={linkClass(section === 'boards')}
        aria-current={section === 'boards' ? 'page' : undefined}
      >
        {t('nav.boards')}
      </Link>
      <EmpresaMenu isCurrent={section === 'empresa'} />
      <Link
        to="/equipes"
        className={linkClass(section === 'teams')}
        aria-current={section === 'teams' ? 'page' : undefined}
      >
        {t('nav.teams')}
      </Link>
      {/* The Eu screen is built apart; its route is added there. */}
      <a
        href="/eu"
        className={linkClass(section === 'me')}
        aria-current={section === 'me' ? 'page' : undefined}
        onClick={navigate}
      >
        {t('nav.me')}
      </a>
    </nav>
  );
}
