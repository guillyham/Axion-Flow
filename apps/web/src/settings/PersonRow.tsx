// One person in the Configurações › Usuários table (UsersTab.tsx), owner choice L1 (2026-12-03):
// Pessoa (photo or initials, the name, and the username under it; no email, owner 2026-12-03),
// Perfil as a badge,
// the first two teams as small chips and "+N" for the rest, and the weekly hours of Jornada. No ⋯:
// a click anywhere on the row opens the person editor (PersonEditor.tsx, choice U3) in place of
// the list, where Desativar and Reativar are too (owner, 2026-12-03); for the keyboard, the name
// is that same button.
import type { PermissionProfileResponse, TeamResponse, UserResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { initials } from '../components/AppShell.js';
import { PersonPhoto } from '../components/PersonPhoto.js';
import { workScheduleQuery } from '../queries.js';
import { splitTeamNames, teamsOf } from './people.js';
import { hoursText, weekMinutes } from './workSchedule.js';

/** The table's columns, in order. */
export const PERSON_COLUMNS = [
  { key: 'person', label: 'settings.users.person' },
  { key: 'profile', label: 'settings.users.profile' },
  { key: 'teams', label: 'settings.users.teams' },
  { key: 'schedule', label: 'settings.users.schedule.title' },
] as const;

/** Clicks on the row's own buttons (the name, "+N") do their own thing. */
const isOnControl = (event: MouseEvent) =>
  (event.target as HTMLElement).closest('button, a, input, select') !== null;

export function PersonRow({
  person,
  isMe,
  teams,
  profiles,
  mayOpen,
  onOpen,
}: {
  person: UserResponse;
  isMe: boolean;
  teams: readonly TeamResponse[];
  profiles: readonly PermissionProfileResponse[];
  /** Whether the person editor opens: `people.edit`, `people.bind_profiles` or `people.deactivate`. */
  mayOpen: boolean;
  onOpen: () => void;
}) {
  const profileName = profiles.find((profile) => profile.id === person.profileId)?.name;
  const teamNames = teamsOf(teams, person.id).map((team) => team.name);

  return (
    <>
      <tr
        className="settings-table__row"
        data-archived={!person.isActive || undefined}
        data-opens={mayOpen || undefined}
        onClick={(event) => {
          if (mayOpen && !isOnControl(event)) onOpen();
        }}
      >
        <td>
          <PersonCell person={person} isMe={isMe} mayOpen={mayOpen} onOpen={onOpen} />
        </td>
        <td>
          {profileName !== undefined && (
            <span className="settings-row__chip" title={profileName}>
              {profileName}
            </span>
          )}
        </td>
        <td>
          <TeamsCell teamNames={teamNames} />
        </td>
        <td>
          <WeeklyHours userId={person.id} />
        </td>
      </tr>
    </>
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

/**
 * The first two teams as small chips, then "+N": a button whose tooltip lists every team, shown
 * on hover and on keyboard focus (CSS), and read out as its description.
 */
function TeamsCell({ teamNames }: { teamNames: readonly string[] }) {
  const { t } = useTranslation();
  const tooltipId = useId();
  const { shown, hidden } = splitTeamNames(teamNames);
  if (shown.length === 0) {
    return <span className="settings-table__muted">{t('settings.users.noTeams')}</span>;
  }

  return (
    <div className="person-teams">
      {shown.map((name) => (
        <span key={name} className="person-teams__team" title={name}>
          {name}
        </span>
      ))}
      {hidden.length > 0 && (
        <span className="person-teams__more-wrap">
          <button
            type="button"
            className="person-teams__more"
            aria-label={t('settings.users.moreTeams', { count: hidden.length })}
            aria-describedby={tooltipId}
          >
            +{hidden.length}
          </button>
          <span className="person-teams__all" role="tooltip" id={tooltipId}>
            {teamNames.join(', ')}
          </span>
        </span>
      )}
    </div>
  );
}

/** "40 h/semana": the week of the person's work schedule (8 hours Monday to Friday by default). */
function WeeklyHours({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const schedule = useQuery(workScheduleQuery(userId));
  if (!schedule.data) return <span className="settings-table__muted">–</span>;
  return (
    <span className="settings-table__number">
      {t('settings.users.weeklyHours', { hours: hoursText(weekMinutes(schedule.data.days)) })}
    </span>
  );
}
