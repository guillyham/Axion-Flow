// A dual list: two lists side by side (what is out, what is in), each with its own search, and
// → ← between them. Several items can be chosen with clicks (a second click un-chooses), Space on
// the focused one, or moved one at a time with a double click; Enter moves the chosen ones. First
// used for a team's people in Configurações › Equipes (user request 2026-11-29).
//
// Each list is an ARIA listbox with multiple selection; the buttons name what they do. Moving is
// the caller's job (`onMoveIn`, `onMoveOut`), so the lists only show what the server has.
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { matchesSearch } from '../settings/listFilter.js';

export type DualListItem = {
  id: string;
  label: string;
  /** Shown after the label, like a team member's "Gestor". */
  detail?: ReactNode;
};

type Props = {
  outsideLabel: string;
  insideLabel: string;
  /** In the order to show them. */
  outside: readonly DualListItem[];
  inside: readonly DualListItem[];
  /** The → button's accessible name. */
  moveInLabel: string;
  /** When nothing may move in: why, shown in place of the outside list and its → button. */
  moveInBlocked?: string;
  /** The ← button's accessible name. */
  moveOutLabel: string;
  /** While a move is being saved: nothing else moves. */
  isBusy?: boolean;
  /** What an empty side says; "Ninguém aqui." when not given (the lists were first of people). */
  emptyLabel?: string;
  onMoveIn: (ids: string[]) => void;
  onMoveOut: (ids: string[]) => void;
};

export function DualList(props: Props) {
  const { t } = useTranslation();
  const [chosenOutside, setChosenOutside] = useState<ReadonlySet<string>>(new Set());
  const [chosenInside, setChosenInside] = useState<ReadonlySet<string>>(new Set());
  const isBusy = props.isBusy ?? false;

  // Only what is still on that side counts: an item moved by somebody else drops out.
  const pickedOutside = props.outside.filter((item) => chosenOutside.has(item.id));
  const pickedInside = props.inside.filter((item) => chosenInside.has(item.id));

  const moveIn = (ids: string[]) => {
    if (isBusy || ids.length === 0) return;
    props.onMoveIn(ids);
    setChosenOutside(new Set());
  };
  const moveOut = (ids: string[]) => {
    if (isBusy || ids.length === 0) return;
    props.onMoveOut(ids);
    setChosenInside(new Set());
  };

  return (
    <div className="dual-list">
      {props.moveInBlocked === undefined ? (
        <DualListSide
          label={props.outsideLabel}
          items={props.outside}
          chosen={chosenOutside}
          setChosen={setChosenOutside}
          onMove={moveIn}
          emptyLabel={props.emptyLabel}
        />
      ) : (
        <div className="dual-list__side">
          <span className="dual-list__title">{props.outsideLabel}</span>
          <p className="dual-list__blocked">{props.moveInBlocked}</p>
        </div>
      )}
      <div className="dual-list__buttons">
        {props.moveInBlocked === undefined && (
          <button
            type="button"
            className="button button--outline dual-list__move"
            aria-label={props.moveInLabel}
            title={props.moveInLabel}
            disabled={isBusy || pickedOutside.length === 0}
            onClick={() => moveIn(pickedOutside.map((item) => item.id))}
          >
            {t('dualList.moveIn')}
          </button>
        )}
        <button
          type="button"
          className="button button--outline dual-list__move"
          aria-label={props.moveOutLabel}
          title={props.moveOutLabel}
          disabled={isBusy || pickedInside.length === 0}
          onClick={() => moveOut(pickedInside.map((item) => item.id))}
        >
          {t('dualList.moveOut')}
        </button>
      </div>
      <DualListSide
        label={props.insideLabel}
        items={props.inside}
        chosen={chosenInside}
        setChosen={setChosenInside}
        onMove={moveOut}
        emptyLabel={props.emptyLabel}
      />
    </div>
  );
}

function DualListSide({
  label,
  items,
  chosen,
  setChosen,
  onMove,
  emptyLabel,
}: {
  label: string;
  items: readonly DualListItem[];
  chosen: ReadonlySet<string>;
  setChosen: (chosen: ReadonlySet<string>) => void;
  onMove: (ids: string[]) => void;
  emptyLabel: string | undefined;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const shown = items.filter((item) => matchesSearch([item.label], query));

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };

  const chosenIds = () => items.filter((item) => chosen.has(item.id)).map((item) => item.id);

  // Up and down move the focus; Space chooses; Enter moves what is chosen (or the focused one).
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    const id = shown[index]!.id;
    if (event.key === ' ') {
      event.preventDefault();
      toggle(id);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const ids = chosenIds();
      onMove(ids.length > 0 ? ids : [id]);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = event.currentTarget.parentElement?.children[index + step];
    if (next instanceof HTMLElement) next.focus();
  };

  return (
    <div className="dual-list__side">
      <div className="dual-list__head">
        <span className="dual-list__title">{label}</span>
        <span className="dual-list__count">{items.length}</span>
      </div>
      <input
        type="search"
        className="input dual-list__search"
        placeholder={t('dualList.search')}
        aria-label={t('dualList.searchIn', { list: label })}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul
        role="listbox"
        aria-label={label}
        aria-multiselectable="true"
        className="dual-list__options"
      >
        {shown.map((item, index) => (
          <li
            key={item.id}
            role="option"
            aria-selected={chosen.has(item.id)}
            tabIndex={0}
            className="dual-list__option"
            onClick={() => toggle(item.id)}
            onDoubleClick={() => onMove([item.id])}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span className="dual-list__label">{item.label}</span>
            {item.detail !== undefined && <span className="dual-list__detail">{item.detail}</span>}
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="dual-list__empty">
          {query.trim() === '' ? (emptyLabel ?? t('dualList.empty')) : t('dualList.noMatch')}
        </p>
      )}
    </div>
  );
}
