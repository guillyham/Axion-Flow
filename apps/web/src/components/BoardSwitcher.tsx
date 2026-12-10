// The board switcher's popover (▾ on the board tab; board.dc.html): only the boards, the current
// one marked "atual". A company can have 130+ boards (an imported history has), so it has a
// "Buscar quadro" field on top, then a list that scrolls inside the popover, which
// never grows past the window. Each row also shows who sees the board and has a ★ that puts it
// among the person's favourites, which are listed first.
//
// Keyboard (combobox with a grid popup, ARIA 1.2): focus stays in the field, ↑/↓ move the
// highlight through the results, Enter opens the highlighted board, Esc closes (useDismiss, in
// the board tab). Tab goes from the field to the highlighted row's ★, the only star in the tab
// order, so 150 boards do not mean 150 tab stops. The matching and the order live in
// boardSwitcherList.ts.
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { boardsQuery } from '../queries.js';
import { matchingBoards, stepHighlight } from './boardSwitcherList.js';
import { Lock, People, Search, Star } from './icons.js';
import { isBoardLocked } from './boardAvailability.js';
import { useBoardFavourites } from './useBoardFavourites.js';

/**
 * Who sees the board. Every board of ours is seen only by its members and the people of its team
 * (visibility.ts); Runrun.it's "Toda a empresa" boards (a building icon) have no match here yet.
 */
function ParticipantsOnly() {
  const { t } = useTranslation();
  const label = t('board.visibility.participants');
  return (
    <span className="board-switcher__visibility" role="img" aria-label={label} title={label}>
      <People />
    </span>
  );
}

function FavouriteStar({
  id,
  boardName,
  starred,
  inTabOrder,
  onToggle,
}: {
  id: string;
  /** In the star's name, so 150 stars do not all read the same to a screen reader. */
  boardName: string;
  starred: boolean;
  inTabOrder: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = starred
    ? t('board.favourite.remove', { name: boardName })
    : t('board.favourite.add', { name: boardName });
  return (
    <button
      id={id}
      type="button"
      className={starred ? 'board-switcher__star board-switcher__star--on' : 'board-switcher__star'}
      aria-label={label}
      title={label}
      tabIndex={inTabOrder ? 0 : -1}
      onClick={onToggle}
    >
      <Star filled={starred} />
    </button>
  );
}

export function BoardSwitcher({
  currentBoardId,
  onClose,
}: {
  currentBoardId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boards = useQuery(boardsQuery);
  const { favouriteIds, setStarred } = useBoardFavourites();
  const [query, setQuery] = useState('');
  // The current board is highlighted on opening, so the list starts where the person is.
  const [highlightedId, setHighlightedId] = useState<string | null>(currentBoardId);
  const search = useRef<HTMLInputElement>(null);
  const idPrefix = useId();
  const gridId = `${idPrefix}-grid`;
  const nameCellId = (boardId: string) => `${idPrefix}-name-${boardId}`;
  const starId = (boardId: string) => `${idPrefix}-star-${boardId}`;

  const results = matchingBoards(boards.data ?? [], query, favouriteIds);
  const foundIndex = results.findIndex((board) => board.id === highlightedId);
  // A search that drops the highlighted board moves the highlight to the first result.
  const highlightedIndex = foundIndex === -1 && results.length > 0 ? 0 : foundIndex;
  const highlighted = results[highlightedIndex] ?? null;

  useEffect(() => search.current?.focus(), []);

  // Keep the highlighted board in sight as ↑/↓ move through a long list.
  const highlightedCellId = highlighted ? nameCellId(highlighted.id) : null;
  useEffect(() => {
    if (!highlightedCellId) return;
    document.getElementById(highlightedCellId)?.scrollIntoView({ block: 'nearest' });
  }, [highlightedCellId]);

  const openBoard = (boardId: string) => {
    onClose();
    void navigate({ to: '/boards/$boardId', params: { boardId } });
  };

  // Starring moves the row (favourites come first), which can take the focus off its star: the
  // star that was pressed gets it back once the list has moved.
  const toggleStar = (boardId: string) => {
    const starWasFocused = document.activeElement?.id === starId(boardId);
    setHighlightedId(boardId);
    setStarred(boardId, !favouriteIds.has(boardId));
    if (starWasFocused) {
      requestAnimationFrame(() => document.getElementById(starId(boardId))?.focus());
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 'down' : 'up';
      const next = stepHighlight(highlightedIndex, results.length, direction);
      setHighlightedId(results[next]?.id ?? null);
      return;
    }
    if (event.key === 'Enter' && highlighted) {
      event.preventDefault();
      openBoard(highlighted.id);
    }
  };

  const loaded = boards.data !== undefined;
  const countText =
    results.length === 0 ? t('board.noMatch') : t('board.matchCount', { count: results.length });

  return (
    <nav className="menu menu--start board-switcher" aria-label={t('board.list')}>
      <label className="board-switcher__search">
        <Search />
        <input
          ref={search}
          type="text"
          role="combobox"
          aria-label={t('board.search')}
          placeholder={t('board.search')}
          aria-haspopup="grid"
          aria-expanded="true"
          aria-controls={gridId}
          aria-autocomplete="list"
          aria-activedescendant={highlightedCellId ?? undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setHighlightedId(null);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="menu__label">{t('board.list')}</div>
      <div id={gridId} className="board-switcher__list" role="grid" aria-label={t('board.list')}>
        {results.map((board) => {
          const isHighlighted = board.id === highlighted?.id;
          const isCurrent = board.id === currentBoardId;
          return (
            <div key={board.id} role="row" className="board-switcher__row">
              {/* Reached from the search field (aria-activedescendant), so it takes no focus of
                  its own, and a click on it must not take the focus from the field either. */}
              <div
                id={nameCellId(board.id)}
                role="gridcell"
                aria-selected={isHighlighted}
                aria-current={isCurrent ? 'page' : undefined}
                className="menu__item board-switcher__item"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => openBoard(board.id)}
              >
                <span className="board-switcher__name">{board.name}</span>
                {isBoardLocked(board) && (
                  <span
                    className="board-switcher__lock"
                    role="img"
                    aria-label={t('boardList.locked')}
                    title={t('boardList.lockedHint')}
                  >
                    <Lock />
                  </span>
                )}
                {isCurrent && <span className="board-switcher__note">{t('board.current')}</span>}
              </div>
              <div role="gridcell" className="board-switcher__cell">
                <ParticipantsOnly />
              </div>
              <div role="gridcell" className="board-switcher__cell">
                <FavouriteStar
                  id={starId(board.id)}
                  boardName={board.name}
                  starred={favouriteIds.has(board.id)}
                  inTabOrder={isHighlighted}
                  onToggle={() => toggleStar(board.id)}
                />
              </div>
            </div>
          );
        })}
      </div>
      {!loaded && <LoadingPlaceholder rows={4} />}
      {loaded && results.length === 0 && (
        <p className="board-switcher__empty" aria-hidden="true">
          {t('board.noMatch')}
        </p>
      )}
      <div role="status" className="visually-hidden">
        {loaded ? countText : ''}
      </div>
    </nav>
  );
}
