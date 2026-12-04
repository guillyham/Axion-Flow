// Who else has the task open right now, at the right of the parts' tabs (task.dc.html): their
// avatars, overlapping, and "Ana e Rafael aqui agora"; each avatar's title says what that person is
// doing. Presence has no backend yet (src/pending/task.ts): nobody is here, so nothing shows.
import { useTranslation } from 'react-i18next';
import { useTaskPresence, type PresentPerson } from '../pending/task.js';
import { Avatar } from './Avatar.js';

const firstName = (person: PresentPerson) => person.name.split(' ')[0] ?? person.name;

export function Presence({ taskNumber }: { taskNumber: number }) {
  const { t, i18n } = useTranslation();
  const people = useTaskPresence(taskNumber);
  if (people.length === 0) return null;

  const names = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
    people.map(firstName),
  );
  const doing = (person: PresentPerson) =>
    t(`presence.activity.${person.activity}`, { name: person.name });

  return (
    <p className="presence">
      {/* Screen readers get the full sentence, with what each person is doing. */}
      <span className="visually-hidden">
        {t('presence.label', { people: people.map(doing).join('; ') })}
      </span>
      <span className="presence__avatars" aria-hidden="true">
        {people.map((person) => (
          <span key={person.id} className="presence__person" title={doing(person)}>
            <Avatar personId={person.id} name={person.name} size="presence" />
          </span>
        ))}
      </span>
      <span aria-hidden="true">{t('presence.here', { names })}</span>
    </p>
  );
}
