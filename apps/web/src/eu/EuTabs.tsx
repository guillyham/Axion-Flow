// The sub-tabs of the Eu screen (eu.html): Tarefas para mim, Que criei, Que sigo (each with its
// count of open tasks) and Tempo. Arrow keys move between them (ARIA tabs pattern).
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { taskTabLabel } from './taskTabLabel.js';

export type EuTab = 'mine' | 'created' | 'follow' | 'time' | 'automations';
const TABS: EuTab[] = ['mine', 'created', 'follow', 'time', 'automations'];

export function EuTabs({
  tab,
  counts,
  panelId,
  onChange,
  personName,
  isCounting = false,
}: {
  tab: EuTab;
  counts: Partial<Record<EuTab, number>>;
  /** The counts are on their way: the task tabs show a grey count, never a 0 that is not true. */
  isCounting?: boolean;
  panelId: string;
  onChange: (tab: EuTab) => void;
  /** Another person's page has task tabs only; Tempo belongs to the signed-in person. */
  personName?: string;
}) {
  const { t } = useTranslation();
  const tabs =
    personName === undefined
      ? TABS
      : TABS.filter((each) => each !== 'time' && each !== 'automations');

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length] ?? tab;
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={
        personName === undefined ? t('eu.tabs') : t('personTasks.tabs', { name: personName })
      }
      className="eu-tabs"
      onKeyDown={onKeyDown}
    >
      {tabs.map((each) => (
        <button
          key={each}
          type="button"
          role="tab"
          data-tab={each}
          className="eu-tabs__tab"
          aria-selected={each === tab}
          aria-controls={panelId}
          tabIndex={each === tab ? 0 : -1}
          onClick={() => onChange(each)}
        >
          {each === 'time' || each === 'automations'
            ? t(`eu.tab.${each}`)
            : taskTabLabel(t, each, personName)}
          {counts[each] !== undefined && <span className="eu-tabs__count">{counts[each]}</span>}
          {isCounting && each !== 'time' && each !== 'automations' && (
            <span className="eu-tabs__count" aria-hidden="true">
              <span className="skeleton skeleton--count" />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
