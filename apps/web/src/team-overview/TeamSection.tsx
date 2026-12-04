// One team of the Equipes overview, as a list (owner's direction B, docs/design/2026-12-04-equipes):
// its name, which folds the list away and back, how many people it has, and a summary of who is
// working and the team's open and delivered tasks; then one row per person (PersonRow.tsx) under
// column headings in words. Capacidade is the person's running sprints, or else the current week
// (capacity/PersonCapacityBar.tsx).
import type { TeamOverviewResponse } from '@rr/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from '../components/icons.js';
import { teamSummary } from './overviewRules.js';
import { PersonRow } from './PersonRow.js';

type OverviewTeam = TeamOverviewResponse['teams'][number];

export function TeamSection({
  team,
  newTaskBoardId,
  now,
}: {
  team: OverviewTeam;
  newTaskBoardId: string | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(true);
  const listId = useId();
  const peopleCount = t('teams.members', { count: team.people.length });

  return (
    <section className="team-overview" aria-label={team.name}>
      <div className="team-overview__head">
        <h2 className="team-overview__heading">
          <button
            type="button"
            className="team-overview__toggle"
            aria-expanded={isOpen}
            aria-controls={listId}
            onClick={() => setIsOpen(!isOpen)}
          >
            <ChevronDown />
            <span className="team-overview__team-name" title={team.name}>
              {team.name}
            </span>
            <span className="team-overview__people-count">
              {isOpen ? peopleCount : t('teams.folded', { people: peopleCount })}
            </span>
          </button>
        </h2>
        {team.people.length > 0 && <TeamSummaryLine team={team} />}
      </div>
      {isOpen && team.people.length === 0 && (
        <p className="team-overview__empty" id={listId}>
          {t('teams.noPeople')}
        </p>
      )}
      {isOpen && team.people.length > 0 && (
        <div className="team-overview__scroll">
          <table className="team-overview__table" id={listId}>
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
            <tbody>
              {team.people.map((person) => (
                <PersonRow
                  key={person.userId}
                  person={person}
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

/** "3 com tarefa em andamento · 38 abertas · 12 entregues em 7 dias", numbers in bold. */
function TeamSummaryLine({ team }: { team: OverviewTeam }) {
  const { t } = useTranslation();
  const { workingCount, openCount, deliveredCount } = teamSummary(team.people);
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
