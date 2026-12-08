// The tag picker: the dashed + (or, in the new-task form, a "Tag" chip) opens a popover with a
// search box over the company's tags (tagOptions.ts says which), each row ticked when the thing
// carries it; a click or Enter puts the tag on or takes it off, and the list stays open for the next
// one. When no tag has the typed name, a row with that name and a NOVO badge creates the tag (no
// colour, as a new tag in Configurações starts) and puts it on. A task editor may create through
// its task; other uses still need the settings permission. Cancelar or Esc closes.
//
// Keyboard as in SearchPicker: the focus stays in the search box, up/down move the highlight. The
// list is fixed to the screen beside its button, as SearchPicker's: in the new-task form it had
// stretched across the whole form (owner, 2026-12-04).
import type { TaskTagResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { useCan } from '../permissions/can.js';
import { keys, tagsQuery } from '../queries.js';
import { offersNewTag, tagsToOffer } from '../task/tagOptions.js';
import { stepHighlight } from './boardSwitcherList.js';
import { Check, Tag } from './icons.js';
import { useFixedMenu } from './PopoverMenu.js';

/** A row of the list: a tag, or the NOVO row that creates one named as typed. */
type Row = { kind: 'tag'; tag: TaskTagResponse } | { kind: 'new'; name: string };

const rowKey = (row: Row) => (row.kind === 'tag' ? row.tag.id : 'new');

export function TagPicker({
  chosen,
  onChange,
  taskNumber,
  chip,
}: {
  /** The tags the thing carries now. */
  chosen: readonly TaskTagResponse[];
  /** Every tag id it should carry after a pick. */
  onChange: (tagIds: string[]) => void;
  taskNumber?: number;
  /** Opens from a chip with this text and look instead of the dashed +. */
  chip?: { text: string; className: string };
}) {
  const { t } = useTranslation();
  const popover = useFixedMenu({ alignment: 'start', belowOnly: true });
  const idPrefix = useId();
  const [query, setQuery] = useState('');
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const tags = useQuery({ ...tagsQuery, enabled: popover.open });
  const mayManageTags = useCan('lists.tags');
  const mayCreateTags = taskNumber !== undefined || mayManageTags;
  const create = useCreateTag(taskNumber);
  const chosenIds = chosen.map((tag) => tag.id);

  const rows: Row[] = tagsToOffer(tags.data ?? [], query, chosenIds).map((tag) => ({
    kind: 'tag',
    tag,
  }));
  if (tags.data && offersNewTag(tags.data, query, mayCreateTags)) {
    rows.push({ kind: 'new', name: query.trim() });
  }
  const foundIndex = rows.findIndex((row) => rowKey(row) === highlightedKey);
  const highlightedIndex = foundIndex === -1 && rows.length > 0 ? 0 : foundIndex;
  const optionId = (row: Row) => `${idPrefix}-${rowKey(row)}`;
  const highlighted = rows[highlightedIndex];

  const toggle = (tagId: string) => {
    const isChosen = chosenIds.includes(tagId);
    onChange(isChosen ? chosenIds.filter((id) => id !== tagId) : [...chosenIds, tagId]);
  };

  const choose = (row: Row) => {
    if (row.kind === 'tag') {
      toggle(row.tag.id);
      return;
    }
    create.mutate(row.name, {
      onSuccess: (tag) => {
        onChange([...chosenIds, tag.id]);
        setQuery('');
        setHighlightedKey(tag.id);
      },
    });
  };

  const close = () => {
    popover.setOpen(false);
    popover.button.current?.focus();
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 'down' : 'up';
      const next = rows[stepHighlight(highlightedIndex, rows.length, direction)];
      setHighlightedKey(next ? rowKey(next) : null);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (highlighted) choose(highlighted);
    }
  };

  return (
    <div className="tag-picker" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className={chip === undefined ? 'round-add' : chip.className}
        aria-label={t('taskTags.add')}
        title={t('taskTags.add')}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => {
          setQuery('');
          setHighlightedKey(null);
          create.reset();
          popover.setOpen(!popover.open);
        }}
      >
        {chip === undefined ? (
          '+'
        ) : (
          <>
            <Tag />
            {chip.text}
          </>
        )}
      </button>
      {popover.open && (
        <div
          className="tag-picker__popover search-picker__popover"
          ref={popover.list}
          style={popover.placement}
          role="dialog"
          aria-label={t('taskTags.title')}
        >
          <input
            type="text"
            role="combobox"
            className="input search-picker__search"
            aria-label={t('taskTags.search')}
            placeholder={t('picker.search')}
            aria-expanded="true"
            aria-controls={`${idPrefix}-list`}
            aria-autocomplete="list"
            aria-activedescendant={highlighted ? optionId(highlighted) : undefined}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlightedKey(null);
            }}
            onKeyDown={onSearchKeyDown}
          />
          <div
            id={`${idPrefix}-list`}
            role="listbox"
            aria-label={t('taskTags.title')}
            aria-multiselectable="true"
            className="search-picker__list"
          >
            {rows.map((row) => (
              <TagRow
                key={rowKey(row)}
                id={optionId(row)}
                row={row}
                isChosen={row.kind === 'tag' && chosenIds.includes(row.tag.id)}
                isHighlighted={row === highlighted}
                onHighlight={() => setHighlightedKey(rowKey(row))}
                onChoose={() => choose(row)}
              />
            ))}
          </div>
          {tags.isSuccess && rows.length === 0 && (
            <p className="search-picker__empty">{t('picker.noMatch')}</p>
          )}
          {create.error && (
            <p className="error-text tag-picker__error" role="alert">
              {create.error instanceof ApiError ? create.error.message : String(create.error)}
            </p>
          )}
          <div className="tag-picker__foot">
            <button type="button" className="button button--ghost" onClick={close}>
              {t('dialog.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One row: ✓ when carried, the tag's colour dot and name; or the typed name with NOVO. */
function TagRow({
  id,
  row,
  isChosen,
  isHighlighted,
  onHighlight,
  onChoose,
}: {
  id: string;
  row: Row;
  isChosen: boolean;
  isHighlighted: boolean;
  onHighlight: () => void;
  onChoose: () => void;
}) {
  const { t } = useTranslation();
  const name = row.kind === 'tag' ? row.tag.name : row.name;
  return (
    // Reached from the search box (aria-activedescendant): a click must not take its focus.
    <div
      id={id}
      role="option"
      aria-selected={isChosen}
      aria-label={row.kind === 'new' ? t('taskTags.create', { name }) : undefined}
      data-highlighted={isHighlighted || undefined}
      className="search-picker__option"
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={onHighlight}
      onClick={onChoose}
    >
      <span className="search-picker__check" aria-hidden="true">
        {isChosen && <Check />}
      </span>
      {row.kind === 'tag' && (
        <span
          className="tag-picker__dot"
          style={row.tag.color ? { background: row.tag.color } : undefined}
          aria-hidden="true"
        />
      )}
      <span className="search-picker__name">{name}</span>
      {row.kind === 'new' && <span className="tag-picker__new">{t('taskTags.new')}</span>}
    </div>
  );
}

/** Creates a tag named as typed, with no colour; the tag list is read again after. */
function useCreateTag(taskNumber?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      taskNumber === undefined
        ? api.createTag({ name, color: null })
        : api.createTaskTag(taskNumber, { name, color: null }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.tags }),
  });
}
