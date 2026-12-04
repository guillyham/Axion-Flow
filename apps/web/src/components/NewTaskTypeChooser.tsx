// "Qual o trabalho?": the Fluxo column before a type is picked (docs/design/new-task/new-task.html,
// frame 2). Choosing the type is choosing the flow, so each type shows the path it follows on this
// board: "3 passos" and its steps, "cria em outro quadro" and where, or "só esta tarefa"
// (newTaskFlowRules.ts). The Tipo chip on the left picks from the same types.
//
// Keyboard as in SearchPicker (ARIA combobox with a listbox): the focus stays in the search box,
// up and down move the highlight, Enter picks. A click picks too.
import type { TaskTypeResponse } from '@rr/shared';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';
import { stepHighlight } from './boardSwitcherList.js';
import { ArrowRight, Bolt, Search } from './icons.js';
import { typesToOffer, type TypeFlow } from './newTaskFlowRules.js';

export function NewTaskTypeChooser({
  types,
  flows,
  onPick,
}: {
  types: readonly TaskTypeResponse[];
  /** The path of each type on this board, by type id. */
  flows: ReadonlyMap<string, TypeFlow>;
  onPick: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const listId = `${idPrefix}-list`;
  const optionId = (type: TaskTypeResponse) => `${idPrefix}-${type.id}`;
  const [search, setSearch] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const offered = typesToOffer(types, flows, search);
  const foundIndex = offered.findIndex((type) => type.id === highlightedId);
  // Without a highlight of its own, the first type is the one Enter picks.
  const highlightedIndex = foundIndex === -1 && offered.length > 0 ? 0 : foundIndex;
  const highlighted = offered[highlightedIndex] ?? null;

  const highlightedOptionId = highlighted ? optionId(highlighted) : null;
  useEffect(() => {
    if (!highlightedOptionId) return;
    document.getElementById(highlightedOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightedOptionId]);

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 'down' : 'up';
      const next = stepHighlight(highlightedIndex, offered.length, direction);
      setHighlightedId(offered[next]?.id ?? null);
      return;
    }
    // Enter here picks the type; Ctrl+Enter still saves the form around it.
    if (event.key === 'Enter' && !matchesAppShortcut(event, 'saveTask')) {
      event.preventDefault();
      if (highlighted) onPick(highlighted.id);
    }
  };

  return (
    <>
      <div className="flow__head">
        <span className="flow__bolt" aria-hidden="true">
          <Bolt />
        </span>
        <h3 className="flow__title">{t('newTask.typeChooser.title')}</h3>
      </div>
      <label className="type-chooser__search">
        <Search />
        <input
          type="text"
          role="combobox"
          className="type-chooser__input"
          aria-label={t('newTask.typeChooser.search')}
          placeholder={t('newTask.typeChooser.search')}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={highlightedOptionId ?? undefined}
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setHighlightedId(null);
          }}
          onKeyDown={onSearchKeyDown}
        />
      </label>
      <div
        id={listId}
        role="listbox"
        aria-label={t('newTask.typeChooser.list')}
        className="type-chooser__list"
      >
        {offered.map((type) => (
          <div
            key={type.id}
            id={optionId(type)}
            role="option"
            aria-selected={type.id === highlighted?.id}
            data-highlighted={type.id === highlighted?.id || undefined}
            className="type-choice"
            // Reached from the search box (aria-activedescendant): a click must not take the focus.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setHighlightedId(type.id)}
            onClick={() => onPick(type.id)}
          >
            <TypeChoice type={type} flow={flows.get(type.id) ?? { kind: 'alone' }} />
          </div>
        ))}
      </div>
      {offered.length === 0 && (
        <p className="type-chooser__empty">{t('newTask.typeChooser.noMatch')}</p>
      )}
      <p className="flow__foot-note">{t('newTask.typeChooser.hint')}</p>
    </>
  );
}

/** A type's name, how far its flow goes, and the path itself. */
function TypeChoice({ type, flow }: { type: TaskTypeResponse; flow: TypeFlow }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="type-choice__name">{type.name}</span>
      <span className="type-choice__reach">{reachText(flow, t)}</span>
      {flow.kind !== 'alone' && (
        <span className="type-choice__path">
          {pathOf(flow, t).map((step, index) => (
            <span key={`${index}-${step}`} className="type-choice__step">
              {index > 0 && <ArrowRight />}
              {step}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

type Translate = ReturnType<typeof useTranslation>['t'];

function reachText(flow: TypeFlow, t: Translate): string {
  if (flow.kind === 'chain') {
    return t('newTask.typeChooser.steps', { count: flow.stepNames.length });
  }
  if (flow.kind === 'otherBoard') return t('newTask.typeChooser.otherBoard');
  return t('newTask.typeChooser.alone');
}

/** The steps by name; a task created on another board says which board. */
function pathOf(flow: TypeFlow, t: Translate): string[] {
  if (flow.kind !== 'otherBoard') return flow.kind === 'chain' ? flow.stepNames : [];
  const [thisType, ...created] = flow.stepNames;
  return [
    thisType ?? '',
    ...created.map((type) =>
      flow.boardName === null
        ? t('newTask.typeChooser.onOtherBoard', { type })
        : t('newTask.typeChooser.onBoard', { type, board: flow.boardName }),
    ),
  ];
}
