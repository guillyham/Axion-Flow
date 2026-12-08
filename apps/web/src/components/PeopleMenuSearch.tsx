// The search box on top of a people list (Alocados in the task summary, Quem faz in Tarefas
// encadeadas and in the new-task form): every select searches (owner rule 2026-12-08). It is
// focused when the list opens and stays on top while the people under it scroll (task.css).
import { matchesEveryWord } from '@rr/shared';
import { useTranslation } from 'react-i18next';

/** The people whose name has every typed word, in any order, ignoring case and accents. */
export function peopleMatching<Person extends { name: string }>(
  people: readonly Person[],
  search: string,
): Person[] {
  return people.filter((person) => matchesEveryWord(person.name, search));
}

export function PeopleMenuSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <input
      type="search"
      className="input people-menu__search"
      aria-label={t('picker.search')}
      placeholder={t('picker.search')}
      autoComplete="off"
      spellCheck={false}
      autoFocus
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
