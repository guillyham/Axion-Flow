// A sprint's headline balances and compact participant rows, each opening to the person's
// occupancy block and Backlog suggestions; calculations stay in the API. Opened for one person
// (Equipes), it shows only that person's block, as their week does: no table of one row repeating
// the ring's numbers (owner, 2026-12-03). People apart from the sprint's capacity (their
// "Conta na capacidade do sprint" off, or their team types all apart) are listed under À parte,
// below the work nobody has (owner, 2026-12-04).
import type {
  BoardCapacityResponse,
  SprintBalance as SprintBalanceData,
  SprintParticipantCapacity,
} from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../task/Avatar.js';
import { CapacityHint } from './CapacityHint.js';
import { CapacitySuggestions } from './CapacitySuggestions.js';
import { occupancyLevel } from './occupancy.js';
import { PersonOccupancy } from './PersonOccupancy.js';
import { SprintParticipantsEditor } from './SprintParticipantsEditor.js';
import { CountingNote, SprintBalance } from './SprintBalance.js';
import { ParticipantCountToggle } from './ParticipantCountToggle.js';
import { capacityDate, capacityHours } from './format.js';

export function SprintCapacity({
  sprint,
  userId,
  showHeading,
}: {
  sprint: BoardCapacityResponse;
  userId?: string;
  showHeading: boolean;
}) {
  const { t } = useTranslation();
  if (userId) return <PersonSprint sprint={sprint} userId={userId} showHeading={showHeading} />;
  const people = sprint.participants;
  const peopleApart = sprint.balance?.peopleApart ?? [];
  const apartOf = (userId: string) => peopleApart.find((apart) => apart.userId === userId);
  const counted = people.filter((person) => !apartOf(person.userId));
  const apart = people.filter((person) => apartOf(person.userId));
  return (
    <section className="capacity-sprint" aria-label={sprint.name}>
      {(showHeading || sprint.tasksWithoutEstimate > 0) && (
        <div className="capacity-sprint__heading">
          {showHeading && (
            <div>
              <h3>{sprint.name}</h3>
              <p className="capacity-period">
                <time dateTime={sprint.startsOn ?? undefined}>{capacityDate(sprint.startsOn)}</time>
                <span aria-hidden="true"> — </span>
                <time dateTime={sprint.endsOn ?? undefined}>{capacityDate(sprint.endsOn)}</time>
              </p>
            </div>
          )}
          {sprint.tasksWithoutEstimate > 0 && (
            <div className="capacity-unestimated">
              {t('capacity.unestimated', { count: sprint.tasksWithoutEstimate })}
              <CapacityHint
                label={t('capacity.unestimatedLabel')}
                text={t('capacity.unestimatedHint')}
              />
            </div>
          )}
        </div>
      )}
      {sprint.capacityMinutes === null ? (
        <p>{t('capacity.noSprint')}</p>
      ) : (
        <>
          {sprint.balance && <SprintBalance balance={sprint.balance} sprint={sprint} />}
          <div className="capacity-people-heading">
            <h4>
              {t('capacity.participants')} <span className="capacity-count">{people.length}</span>
            </h4>
            <CapacityHint label={t('capacity.participants')} text={t('capacity.fullEstimate')} />
            <SprintParticipantsEditor
              boardId={sprint.boardId}
              selectedIds={people.map((person) => person.userId)}
            />
          </div>
          {people.length === 0 ? (
            <p className="capacity-empty">{t('capacity.noParticipants')}</p>
          ) : (
            <>
              <div className="capacity-people-columns" aria-hidden="true">
                <span>{t('capacity.person')}</span>
                <span>{t('capacity.allocated')}</span>
                <span>{t('capacity.free')}</span>
                <span>{t('capacity.usage')}</span>
              </div>
              <div className="capacity-people-list">
                {counted.map((person) => (
                  <PersonCapacity key={person.userId} boardId={sprint.boardId} person={person} />
                ))}
                {sprint.balance && <UnassignedWork balance={sprint.balance} />}
              </div>
              {apart.length > 0 && (
                <>
                  <div className="capacity-people-apart-heading">
                    <h5>
                      {t('capacity.peopleApart')}{' '}
                      <span className="capacity-count">{apart.length}</span>
                    </h5>
                    <CapacityHint
                      label={t('capacity.peopleApart')}
                      text={t('capacity.peopleApartHint')}
                    />
                  </div>
                  <div className="capacity-people-list capacity-people-list--apart">
                    {apart.map((person) => (
                      <PersonCapacity
                        key={person.userId}
                        boardId={sprint.boardId}
                        person={person}
                        apart={apartOf(person.userId)}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** One person's sprint: the occupancy block and suggestions, under the sprint's name when the
 * dialog shows more than one sprint (the header names a single one). */
function PersonSprint({
  sprint,
  userId,
  showHeading,
}: {
  sprint: BoardCapacityResponse;
  userId: string;
  showHeading: boolean;
}) {
  const { t } = useTranslation();
  const person = sprint.participants.find((participant) => participant.userId === userId);
  return (
    <section className="capacity-sprint capacity-person-view" aria-label={sprint.name}>
      {showHeading && (
        <div>
          <h3>{sprint.name}</h3>
          <p className="capacity-period">
            <time dateTime={sprint.startsOn ?? undefined}>{capacityDate(sprint.startsOn)}</time>
            <span aria-hidden="true"> — </span>
            <time dateTime={sprint.endsOn ?? undefined}>{capacityDate(sprint.endsOn)}</time>
          </p>
        </div>
      )}
      {person ? (
        <>
          <CountingNote sprint={sprint} />
          <PersonOccupancy person={person} />
          <CapacitySuggestions person={person} />
        </>
      ) : (
        <p className="capacity-empty">{t('capacity.noParticipants')}</p>
      )}
    </section>
  );
}

/** Why a participant is apart from the sprint's capacity, as the balance says it. */
type ApartReason = SprintBalanceData['peopleApart'][number];

/**
 * One participant's row. `apart` is set for people apart from the sprint's capacity: their row
 * stays, but their hours are not in the sprint balance above.
 */
function PersonCapacity({
  boardId,
  person,
  apart,
}: {
  boardId: string;
  person: SprintParticipantCapacity;
  apart?: ApartReason;
}) {
  const { t } = useTranslation();
  return (
    <details className="capacity-person" data-apart={apart ? true : undefined}>
      <summary>
        <span className="capacity-person__identity">
          <Avatar personId={person.userId} name={person.name} size="title" />
          <span className="capacity-person__name">
            <strong title={person.name}>{person.name}</strong>
            <small>
              {t('capacity.personCapacity', { hours: capacityHours(person.capacityMinutes) })}
              {apart && (
                <span className="capacity-person__apart">
                  {' · '}
                  {apartText(apart, t)}
                </span>
              )}
            </small>
          </span>
        </span>
        <span
          className="capacity-person__amount"
          aria-label={t('capacity.allocated') + ': ' + capacityHours(person.allocatedMinutes)}
        >
          <small>{t('capacity.allocated')}</small>
          {capacityHours(person.allocatedMinutes)}
        </span>
        <span
          className={
            'capacity-person__amount capacity-person__free' +
            (person.freeMinutes < 0 ? ' capacity-exceeded' : '')
          }
          aria-label={t('capacity.free') + ': ' + capacityHours(person.freeMinutes)}
        >
          <small>{t('capacity.free')}</small>
          {capacityHours(person.freeMinutes)}
        </span>
        <progress
          max={Math.max(1, person.capacityMinutes)}
          value={Math.min(
            Math.max(0, person.allocatedMinutes),
            Math.max(1, person.capacityMinutes),
          )}
          aria-label={t('capacity.allocated')}
          data-level={occupancyLevel(person.allocatedMinutes, person.capacityMinutes)}
        />
      </summary>
      <div className="capacity-person__details">
        <ParticipantCountToggle boardId={boardId} person={person} />
        <PersonOccupancy person={person} />
        <CapacitySuggestions person={person} />
      </div>
    </details>
  );
}

/** "fora da capacidade do sprint", or "Teste, fora da conta do sprint" for team types. */
function apartText(apart: ApartReason, t: TFunction): string {
  if (!apart.isCountedInCapacity) return t('capacity.personNotCounted');
  if (apart.typeNames.length === 0) return t('capacity.personApartAnyType');
  return t('capacity.personApart', { types: apart.typeNames.join(', ') });
}

/**
 * The last row of the counted people: the work nobody has yet, which comes out of the sprint's
 * hours and not out of one person's (a Revisão is first come, first served). One total: its
 * types are in the table above, so they are not listed again.
 */
function UnassignedWork({ balance }: { balance: SprintBalanceData }) {
  const { t } = useTranslation();
  const minutes = balance.unassignedMinutes + balance.plannedMinutes;
  if (minutes === 0) return null;
  return (
    <div className="capacity-unassigned">
      <span className="capacity-unassigned__name">
        <strong>{t('capacity.balanceUnassignedRow')}</strong>
        <CapacityHint
          label={t('capacity.balanceUnassignedRow')}
          text={t('capacity.balanceUnassignedHint')}
        />
      </span>
      <span className="capacity-unassigned__note">{t('capacity.balanceUnassignedNote')}</span>
      <strong className="capacity-unassigned__total">{capacityHours(-minutes)}</strong>
    </div>
  );
}
