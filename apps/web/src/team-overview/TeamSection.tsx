// One team of the Equipes overview, as a list (owner's direction B, docs/design/2026-12-04-equipes):
// a bar with its name, how many people it has, and a summary of who is working and the team's open
// and delivered tasks; then one row per person (PersonRow.tsx) under
// column headings in words. Capacidade is the person's running sprints, or else the current week
// (capacity/PersonCapacityBar.tsx). The people come first; their capacity and tasks fill in as
// they arrive, placeholders meanwhile (overviewParts.ts).
//
// A click anywhere on the bar folds the list away and back, and the page remembers it
// (foldedTeams.ts). Only the name did before, with a small arrow, and nobody could tell (owner,
// 2026-12-15).
import type {
  OverviewPersonCountsResponse,
  PersonCapacity,
  TeamOverviewPeopleResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from '../components/icons.js';
import { meQuery } from '../queries.js';
import { isTeamFolded, rememberTeamFolded } from './foldedTeams.js';
import { pieceFor, piecesFor, type OverviewPart } from './overviewParts.js';
import { teamSummary } from './overviewRules.js';
import { PersonRow } from './PersonRow.js';
import { Placeholder } from './Placeholder.js';

type OverviewTeam = TeamOverviewPeopleResponse['teams'][number];

export function TeamSection({
  team,
  capacity,
  tasks,
  newTaskBoardId,
  now,
}: {
  team: OverviewTeam;
  capacity: OverviewPart<PersonCapacity | null>;
  tasks: OverviewPart<OverviewPersonCountsResponse>;
  newTaskBoardId: string | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const viewerId = useQuery(meQuery).data?.id ?? null;
  const [isOpen, setIsOpen] = useState(() => viewerId === null || !isTeamFolded(viewerId, team.id));
  const listId = useId();
  const peopleCount = t('teams.members', { count: team.people.length });
  const toggle = () => {
    if (viewerId !== null) rememberTeamFolded(viewerId, team.id, isOpen);
    setIsOpen(!isOpen);
  };

  return (
    <section className="team-overview" aria-label={team.name}>
      <div className="team-overview__head">
        <h2 className="team-overview__heading">
          <button
            type="button"
            className="team-overview__toggle"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listId : undefined}
            title={t(isOpen ? 'teams.fold' : 'teams.unfold')}
            onClick={toggle}
          >
            <span className="team-overview__arrow">
              <ChevronDown size={16} />
            </span>
            <span className="team-overview__team-name" title={team.name}>
              {team.name}
            </span>
            <span className="team-overview__people-count">
              {isOpen ? peopleCount : t('teams.folded', { people: peopleCount })}
            </span>
          </button>
        </h2>
        {team.people.length > 0 && <TeamSummaryLine team={team} tasks={tasks} />}
      </div>
      {isOpen && team.people.length === 0 && (
        <p className="team-overview__empty" id={listId}>
          {t('teams.noPeople')}
        </p>
      )}
      {isOpen && team.people.length > 0 && (
        <div className="team-overview__scroll">
          <table
            className="team-overview__table"
            id={listId}
            aria-busy={capacity.state === 'loading' || tasks.state === 'loading'}
          >
            <TeamTableHead />
            <tbody>
              {team.people.map((person) => (
                <PersonRow
                  key={person.userId}
                  person={person}
                  capacity={pieceFor(capacity, person.userId)}
                  tasks={pieceFor(tasks, person.userId)}
                  newTaskBoardId={newTaskBoardId}
                  now={now}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The column headings in words, the same on every team's list and on the placeholders. */
export function TeamTableHead() {
  const { t } = useTranslation();
  return (
    <thead>
      <tr>
        <th scope="col" className="team-overview__person-column">
          {t('teams.columns.person')}
        </th>
        <th scope="col">{t('teams.columns.workingOn')}</th>
        <th scope="col" className="team-overview__capacity">
          {t('capacity.availabilityColumn')}
        </th>
        <th scope="col" className="team-overview__open">
          {t('teams.columns.open')}
        </th>
        <th scope="col" className="team-overview__delivered">
          {t('teams.columns.delivered')}
        </th>
        <th scope="col" className="team-overview__add">
          <span className="visually-hidden">{t('teams.columns.newTask')}</span>
        </th>
      </tr>
    </thead>
  );
}

/**
 * "3 com tarefa em andamento · 38 abertas · 12 entregues em 7 dias", numbers in bold; a
 * placeholder until everyone's tasks have arrived, nothing if they could not be read.
 */
function TeamSummaryLine({
  team,
  tasks,
}: {
  team: OverviewTeam;
  tasks: OverviewPart<OverviewPersonCountsResponse>;
}) {
  const { t } = useTranslation();
  const people = piecesFor(
    tasks,
    team.people.map((person) => person.userId),
  );
  if (people.state === 'failed') return null;
  if (people.state === 'loading') {
    return (
      <p className="team-overview__summary">
        <Placeholder size="line" />
      </p>
    );
  }

  const { workingCount, openCount, deliveredCount } = teamSummary(people.value);
  // The number is bold and apart from its words; the words still agree with it.
  const parts = [
    { count: workingCount, words: t('teams.summary.working') },
    { count: openCount, words: t('teams.summary.open', { count: openCount }) },
    { count: deliveredCount, words: t('teams.summary.delivered', { count: deliveredCount }) },
  ];

  return (
    <p className="team-overview__summary">
      {parts.map((part) => (
        <span key={part.words}>
          <b>{part.count}</b> {part.words}
        </span>
      ))}
    </p>
  );
}
