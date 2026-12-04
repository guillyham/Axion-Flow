// The panel under "Buscar em tudo": the results in groups (Tarefas, Quadros, Projetos, Clientes,
// Pessoas), or "Nada encontrado" when nothing matches. Options are indexed across groups, so the
// field's `aria-activedescendant` names one option whatever its group.
import { useTranslation } from 'react-i18next';
import { BoardIcon, Flag } from '../components/icons.js';
import { Avatar } from '../task/Avatar.js';
import { Highlighted } from './Highlighted.js';
import type { SearchOption, SearchSection } from './searchOptions.js';

type OptionProps = {
  id: string;
  option: SearchOption;
  words: string[];
  isActive: boolean;
  onChoose: (option: SearchOption) => void;
};

function TaskOptionContent({
  option,
  words,
}: {
  option: Extract<SearchOption, { group: 'tasks' }>;
  words: string[];
}) {
  const { t } = useTranslation();
  const { task } = option;
  return (
    <>
      <span className="search-everything__number">
        #<Highlighted text={String(task.number)} words={words} />
      </span>
      <span className="search-everything__text">
        <span className="search-everything__title">
          <Highlighted text={task.title} words={words} />
        </span>
        <span className="search-everything__context">
          {task.boardName} · {task.stageName}
          {task.matchedIn === 'description' && ` · ${t('search.inDescription')}`}
        </span>
      </span>
      {task.isUrgent && (
        <span className="search-everything__urgent" title={t('search.urgent')}>
          <Flag filled size={13} />
        </span>
      )}
      {task.assignee && <Avatar personId={task.assignee.id} name={task.assignee.name} />}
    </>
  );
}

function SearchOptionRow({ id, option, words, isActive, onChoose }: OptionProps) {
  const choosable = option.href !== null;
  const classNames = ['search-everything__option'];
  if (option.group === 'tasks' && option.task.isDelivered) {
    classNames.push('search-everything__option--delivered');
  }
  return (
    <div
      id={id}
      role="option"
      aria-selected={isActive}
      aria-disabled={choosable ? undefined : true}
      className={classNames.join(' ')}
      // mousedown, not click: the field must not lose focus before the choice is made.
      onMouseDown={(event) => {
        event.preventDefault();
        onChoose(option);
      }}
    >
      {option.group === 'tasks' ? (
        <TaskOptionContent option={option} words={words} />
      ) : (
        <>
          {option.group === 'boards' && <BoardIcon />}
          <span className="search-everything__text">
            <span className="search-everything__title">
              <Highlighted text={option.name} words={words} />
            </span>
            {option.detail && (
              <span className="search-everything__context">
                <Highlighted text={option.detail} words={words} />
              </span>
            )}
          </span>
        </>
      )}
    </div>
  );
}

export function SearchResultList({
  listId,
  query,
  words,
  sections,
  activeIndex,
  onChoose,
}: {
  listId: string;
  query: string;
  words: string[];
  sections: SearchSection[];
  activeIndex: number;
  onChoose: (option: SearchOption) => void;
}) {
  const { t } = useTranslation();
  let index = -1;
  return (
    <div className="search-everything__results">
      {sections.length === 0 ? (
        <p className="search-everything__empty" role="status">
          {t('search.none', { query })}
        </p>
      ) : (
        <div id={listId} role="listbox" aria-label={t('search.results')}>
          {sections.map((section) => (
            <div
              key={section.group}
              role="group"
              aria-labelledby={`${listId}-${section.group}`}
              className="search-everything__group"
            >
              <div
                id={`${listId}-${section.group}`}
                role="presentation"
                className="search-everything__heading"
              >
                {t(`search.group.${section.group}`)}
              </div>
              {section.options.map((option) => {
                index += 1;
                return (
                  <SearchOptionRow
                    key={option.key}
                    id={`${listId}-${index}`}
                    option={option}
                    words={words}
                    isActive={index === activeIndex}
                    onChoose={onChoose}
                  />
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
