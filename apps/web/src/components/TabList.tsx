// A row of ARIA tabs: ← → Home End move between them and open them, and only the current tab is
// in the Tab order. Board Configurações uses it twice (Geral · Acesso · Automações, and inside
// Automações, Tarefas seguintes · Regras de colunas); `className` picks the look. A vertical list
// (Meu perfil's sections) also answers ↑ ↓, and keeps ← → for when a narrow window lays it out
// as a row.
import { useRef, type KeyboardEvent } from 'react';

export function TabList<Tab extends string>({
  tabs,
  current,
  onChange,
  label,
  labelOf,
  tabId,
  panelId,
  className,
  tabClassName,
  orientation = 'horizontal',
}: {
  tabs: readonly Tab[];
  current: Tab;
  onChange: (tab: Tab) => void;
  /** Names the row for screen readers. */
  label: string;
  labelOf: (tab: Tab) => string;
  tabId: (tab: Tab) => string;
  panelId: (tab: Tab) => string;
  /** The classes of the row and of each tab, which give it its look. */
  className: string;
  tabClassName: string;
  orientation?: 'horizontal' | 'vertical';
}) {
  const buttons = useRef(new Map<Tab, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent) => {
    const index = tabs.indexOf(current);
    const next = (index + 1) % tabs.length;
    const previous = (index - 1 + tabs.length) % tabs.length;
    const targets: Record<string, number> = {
      ArrowRight: next,
      ArrowLeft: previous,
      Home: 0,
      End: tabs.length - 1,
    };
    if (orientation === 'vertical') {
      targets.ArrowDown = next;
      targets.ArrowUp = previous;
    }
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const chosen = tabs[target]!;
    onChange(chosen);
    buttons.current.get(chosen)?.focus();
  };

  return (
    <div className={className} role="tablist" aria-label={label} aria-orientation={orientation}>
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={tabId(tab)}
          aria-controls={panelId(tab)}
          aria-selected={tab === current}
          tabIndex={tab === current ? 0 : -1}
          className={tabClassName}
          ref={(element) => {
            if (element) buttons.current.set(tab, element);
          }}
          onClick={() => onChange(tab)}
          onKeyDown={onKeyDown}
        >
          {labelOf(tab)}
        </button>
      ))}
    </div>
  );
}
