// The teams of the Equipes overview, under the page's heading (routes/teams.tsx). Each part comes
// from its own request (2026-12-09, the whole screen used to wait on the slowest count): the teams
// and their people, quick, then each person's capacity and their tasks, which fill in as they
// arrive. Before the people arrive, two placeholder lists stand where the teams will be.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  teamOverviewCapacityQuery,
  teamOverviewPeopleQuery,
  teamOverviewTasksQuery,
} from '../queries.js';
import { overviewPart } from './overviewParts.js';
import { Placeholder } from './Placeholder.js';
import { TeamSection, TeamTableHead } from './TeamSection.js';

/** How many teams and rows the placeholder lists show before the people arrive. */
const PLACEHOLDER_TEAMS = 2;
const PLACEHOLDER_ROWS = 3;

export function TeamOverviewTeams({
  newTaskBoardId,
  now,
}: {
  newTaskBoardId: string | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const people = useQuery(teamOverviewPeopleQuery);
  const capacityQuery = useQuery(teamOverviewCapacityQuery);
  const tasksQuery = useQuery(teamOverviewTasksQuery);
  const capacity = overviewPart(capacityQuery, (person) => person.availability ?? null);
  const tasks = overviewPart(tasksQuery, (person) => person);
  const hasFailed = people.isError || capacity.state === 'failed' || tasks.state === 'failed';

  const teams = people.data?.teams;
  return (
    <>
      {hasFailed && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {people.isPending && <PlaceholderTeams />}
      {teams && teams.length === 0 && <p className="notice">{t('teams.empty')}</p>}
      {teams?.map((team) => (
        <TeamSection
          key={team.id}
          team={team}
          capacity={capacity}
          tasks={tasks}
          newTaskBoardId={newTaskBoardId}
          now={now}
        />
      ))}
    </>
  );
}

/** Where the teams will be, with the lists' real column headings, while the people come. */
function PlaceholderTeams() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true">
      <p className="visually-hidden" role="status">
        {t('app.loading')}
      </p>
      {Array.from({ length: PLACEHOLDER_TEAMS }, (_, teamIndex) => (
        <div className="team-overview" key={teamIndex} aria-hidden="true">
          <div className="team-overview__head">
            <Placeholder size="short" />
          </div>
          <div className="team-overview__scroll">
            <table className="team-overview__table">
              <TeamTableHead />
              <tbody>
                {Array.from({ length: PLACEHOLDER_ROWS }, (_, rowIndex) => (
                  <PlaceholderRow key={rowIndex} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

function PlaceholderRow() {
  return (
    <tr className="team-overview__row">
      <th scope="row">
        <Placeholder size="short" />
      </th>
      <td>
        <Placeholder size="line" />
      </td>
      <td className="team-overview__capacity">
        <Placeholder size="line" />
      </td>
      <td className="team-overview__open">
        <Placeholder size="count" />
      </td>
      <td className="team-overview__delivered">
        <Placeholder size="count" />
      </td>
      <td className="team-overview__add" />
    </tr>
  );
}
