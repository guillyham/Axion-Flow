// One person in the Configurações › Usuários table (UsersTab.tsx): Pessoa (photo or initials, the
// name, and the username under it), E-mail, Perfil as a badge, the weekly hours of Jornada, and
// Férias (away until when, or off next from when). Owner, 2026-12-09, after Runrun.it's users
// list; Equipes left the table then ("unnecessary"), the team filter stays. No ⋯: a click on the
// row opens the person editor (PersonEditor.tsx, choice U3) in place of the list, at the part the
// clicked cell shows (`data-opens-at`): Jornada at Jornada, Férias at Férias e folgas. For the
// keyboard, the name is that same button and opens the editor at the top.
import type { UserResponse } from '@rr/shared';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { initials } from '../components/AppShell.js';
import { PersonPhoto } from '../components/PersonPhoto.js';
import type { PersonColumnKey, PersonFacts, TimeOffStatus } from './peopleTable.js';
import { hoursText, shortDay, todayHere } from './workSchedule.js';

/** Clicks on the row's own buttons (the name) do their own thing. */
const isOnControl = (event: MouseEvent) =>
  (event.target as HTMLElement).closest('button, a, input, select') !== null;

/** The column of the clicked cell, which says where the editor opens. */
function clickedColumn(event: MouseEvent): PersonColumnKey | undefined {
  const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-opens-at]');
  return cell?.dataset.opensAt as PersonColumnKey | undefined;
}

export function PersonRow({
  person,
  isMe,
  facts,
  showProfile,
  mayOpen,
  onOpen,
}: {
  person: UserResponse;
  isMe: boolean;
  facts: PersonFacts;
  /** Perfil is a column only for those who see the profiles' names. */
  showProfile: boolean;
  /** Whether the person editor opens: `people.edit`, `people.bind_profiles` or `people.deactivate`. */
  mayOpen: boolean;
  /** Opens the editor, at the part of `column` when given. */
  onOpen: (column?: PersonColumnKey) => void;
}) {
  const { t } = useTranslation();
  return (
    <tr
      className="settings-table__row"
      data-archived={!person.isActive || undefined}
      data-opens={mayOpen || undefined}
      onClick={(event) => {
        if (mayOpen && !isOnControl(event)) onOpen(clickedColumn(event));
      }}
    >
      <td data-opens-at="person">
        <PersonCell person={person} isMe={isMe} mayOpen={mayOpen} onOpen={() => onOpen()} />
      </td>
      <td data-opens-at="email">
        {person.email ? (
          <span className="settings-table__clip person-row__value" title={person.email}>
            {person.email}
          </span>
        ) : (
          <span className="settings-table__muted">–</span>
        )}
      </td>
      {showProfile && (
        <td data-opens-at="profile">
          {facts.profileName !== undefined && (
            <span className="settings-row__chip" title={facts.profileName}>
              {facts.profileName}
            </span>
          )}
        </td>
      )}
      <td data-opens-at="schedule">
        {facts.weekMinutes === undefined ? (
          <span className="settings-table__muted">–</span>
        ) : (
          <span className="settings-table__number person-row__value">
            {t('settings.users.weeklyHours', { hours: hoursText(facts.weekMinutes) })}
          </span>
        )}
      </td>
      <td data-opens-at="timeOff">
        <TimeOffCell status={facts.timeOff} />
      </td>
    </tr>
  );
}

/**
 * The photo or initials, the name ("você" on one's own row, "Inativo" when deactivated), and the
 * username under it. The name opens the editor when it may.
 */
function PersonCell({
  person,
  isMe,
  mayOpen,
  onOpen,
}: {
  person: UserResponse;
  isMe: boolean;
  mayOpen: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="person-cell">
      <span className="avatar person-cell__avatar" aria-hidden="true">
        <PersonPhoto url={person.photoUrl} fallback={initials(person.name)} />
      </span>
      <div className="person-name">
        <div className="person-name__line">
          {mayOpen ? (
            <button
              type="button"
              className="person-name__name person-name__open settings-table__clip"
              aria-label={t('settings.editOf', { name: person.name })}
              title={t('settings.editOf', { name: person.name })}
              onClick={onOpen}
            >
              {person.name}
            </button>
          ) : (
            <span className="person-name__name settings-table__clip" title={person.name}>
              {person.name}
            </span>
          )}
          {isMe && <span className="settings-row__chip">{t('settings.users.you')}</span>}
          {!person.isActive && (
            <span className="settings-row__archived">{t('settings.users.inactive')}</span>
          )}
        </div>
        <span className="person-name__username settings-table__clip" title={person.username}>
          {person.username}
        </span>
      </div>
    </div>
  );
}

/** "Até 11/12" as a badge while away, "A partir de 20/12" for the next period, else "–". */
function TimeOffCell({ status }: { status: TimeOffStatus | undefined }) {
  const { t } = useTranslation();
  const today = todayHere();
  if (status?.kind === 'away') {
    return (
      <span className="settings-row__chip person-row__away">
        {t('settings.users.timeOff.awayUntil', { day: shortDay(status.endsOn, today) })}
      </span>
    );
  }
  if (status?.kind === 'coming') {
    return (
      <span className="settings-table__number person-row__value">
        {t('settings.users.timeOff.comingFrom', { day: shortDay(status.startsOn, today) })}
      </span>
    );
  }
  return <span className="settings-table__muted">–</span>;
}
