// The comment text box with @ mentions (plan Task W3; Decision 5). Typing `@` and the start of a
// name opens a list of the people who can be mentioned; arrows choose, Enter or Tab (or a click)
// writes the full name and reports the person. Esc closes the list without closing the task
// window. Ctrl+Enter sends the comment.
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { foldedForSearch } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';
import { insertMention, mentionQueryAt, type MentionedPerson } from './mentions.js';

/** The people one of whose names starts with what was typed after the `@`. */
function matching(people: readonly MentionedPerson[], query: string): MentionedPerson[] {
  const wanted = foldedForSearch(query);
  return people.filter((person) => {
    const words = foldedForSearch(person.name).split(/\s+/);
    return words.some((word) => word.startsWith(wanted));
  });
}

type Props = {
  value: string;
  onChange(value: string): void;
  onMention(person: MentionedPerson): void;
  onSubmit(): void;
  people: readonly MentionedPerson[];
  label: string;
  placeholder?: string;
  className?: string;
};

export function MentionInput({
  value,
  onChange,
  onMention,
  onSubmit,
  people,
  label,
  placeholder,
  className,
}: Props) {
  const { t } = useTranslation();
  const listId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState<{ start: number; caret: number; query: string } | null>(
    null,
  );
  const [active, setActive] = useState(0);
  const choices = typing ? matching(people, typing.query) : [];
  const isOpen = choices.length > 0;

  const look = (text: string, caret: number) => {
    const found = mentionQueryAt(text, caret);
    setTyping(found ? { ...found, caret } : null);
    setActive(0);
  };

  const pick = (person: MentionedPerson) => {
    if (!typing) return;
    const next = insertMention(value, typing.start, typing.caret, person.name);
    onChange(next.text);
    onMention(person);
    setTyping(null);
    // Put the caret after the name once React has written the new text.
    requestAnimationFrame(() => box.current?.setSelectionRange(next.caret, next.caret));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matchesAppShortcut(event, 'sendComment')) {
      event.preventDefault();
      onSubmit();
      return;
    }
    if (!isOpen) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + choices.length) % choices.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      pick(choices[active]!);
    } else if (event.key === 'Escape') {
      // Marked handled, so inside the task window Esc closes this list, not the window.
      event.preventDefault();
      event.stopPropagation();
      setTyping(null);
    }
  };

  return (
    <div className="mention-input">
      <textarea
        ref={box}
        className={className}
        aria-label={label}
        placeholder={placeholder}
        rows={2}
        value={value}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen ? `${listId}-${active}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          look(event.target.value, event.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setTyping(null)}
      />
      {isOpen && (
        <ul
          className="people-menu mention-input__list"
          role="listbox"
          id={listId}
          aria-label={t('comments.mention')}
        >
          {choices.map((person, index) => (
            <li
              key={person.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className="people-menu__item"
              // mousedown, not click: a click would blur the box first and close the list.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
            >
              {person.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
