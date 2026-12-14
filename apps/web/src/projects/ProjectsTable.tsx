// The table of Todos os projetos (and of a client's page): one row per project, the columns the
// person chose (the eye; a default set until they choose), every one sortable, the name a link to the
// project's page. A closed project's row is dimmed (it stays readable, and its link works). Aberto
// is a switch that opens or closes the project in place (ProjectOpenSwitch.tsx). Until the projects
// come, the headings show over placeholder rows (owner request 2026-12-10).
import type { ProjectSortKey, ProjectSummaryResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { PlaceholderTableRows } from '../components/LoadingPlaceholder.js';
import { ActivityCell } from '../lists/Bars.js';
import { formatDay, formatMomentDay } from '../lists/listDates.js';
import { SortableHeader, type SortState } from '../lists/SortableHeader.js';
import { isTotalColumn, TotalCell } from '../lists/TotalCell.js';
import { ProjectOpenSwitch } from './ProjectOpenSwitch.js';

/**
 * Every column the list can show, in its order; the name always shows. The API's sort keys
 * (`projectSortKeys`) in the table's own order: Horas investidas beside Atividade, whose hours are
 * the week's (owner, 2026-12-14). projectColumns.test.ts keeps it holding every key once.
 */
export const PROJECT_COLUMNS: readonly ProjectSortKey[] = [
  'name',
  'visibility',
  'activity',
  'workedHours',
  'isOpen',
  'client',
  'createdAt',
  'startsOn',
  'closedAt',
  'desiredDueOn',
  'daysLate',
  'remainingHours',
  'totalHours',
  'hoursProgress',
  'notAssignedTasks',
  'queuedTasks',
  'workingTasks',
  'deliveredTasks',
  'totalTasks',
  'tasksProgress',
];
/** The columns the eye offers: all but the name. */
export const CHOOSABLE_PROJECT_COLUMNS = PROJECT_COLUMNS.filter((column) => column !== 'name');

export function ProjectsTable({
  projects,
  shown,
  sort,
  onSort,
  canEdit,
}: {
  /** The page's projects; undefined while they come. */
  projects: readonly ProjectSummaryResponse[] | undefined;
  /** The chosen columns besides the name. */
  shown: readonly ProjectSortKey[];
  sort: SortState<ProjectSortKey>;
  onSort: (sort: SortState<ProjectSortKey>) => void;
  /** The person may open and close projects (the "clientes e projetos" switch). */
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const columns = PROJECT_COLUMNS.filter((column) => column === 'name' || shown.includes(column));
  return (
    <div className="list-table-scroll">
      <table className="list-table projects-table" aria-busy={projects === undefined}>
        <thead>
          <tr>
            {columns.map((column) => (
              <SortableHeader
                key={column}
                columnKey={column}
                label={t(`projects.column.${column}`)}
                current={sort}
                onSort={onSort}
                className={`projects-table__${column}`}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {projects === undefined && <PlaceholderTableRows columns={columns.length} />}
          {projects?.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="list-table__empty">
                {t('projects.empty')}
              </td>
            </tr>
          )}
          {projects?.map((project) => (
            <tr
              key={project.id}
              className="list-table__row"
              data-closed={project.isClosed ? 'true' : undefined}
            >
              {columns.map((column) => (
                <td key={column}>
                  <ProjectCell column={column} project={project} canEdit={canEdit} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProjectCell({
  column,
  project,
  canEdit,
}: {
  column: ProjectSortKey;
  project: ProjectSummaryResponse;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  if (isTotalColumn(column)) {
    // A total column just chosen in the eye: its figures come with the next page.
    if (project.totals === undefined) return null;
    return <TotalCell column={column} totals={project.totals} />;
  }
  switch (column) {
    case 'name':
      return (
        <Link
          to="/projetos/$projectId"
          params={{ projectId: project.id }}
          className="list-table__link"
        >
          {project.name}
        </Link>
      );
    case 'visibility':
      return project.isVisibleToEveryone
        ? t('projects.visibleToEveryone')
        : t('projects.selectedPeople');
    case 'activity':
      return <ActivityCell seconds={project.activitySeconds} byDay={project.activityByDay} />;
    case 'isOpen':
      return <ProjectOpenSwitch project={project} canEdit={canEdit} />;
    case 'client':
      return (
        <Link
          to="/clientes/$clientId"
          params={{ clientId: project.clientId }}
          className="list-table__plain-link"
        >
          {project.clientName}
        </Link>
      );
    case 'createdAt':
      return formatMomentDay(project.createdAt);
    case 'startsOn':
      return project.startsOn ? formatDay(project.startsOn) : t('projects.noStart');
    case 'closedAt':
      return project.closedAt ? formatMomentDay(project.closedAt) : t('projects.noDelivery');
    case 'desiredDueOn':
      return project.desiredDueOn ? formatDay(project.desiredDueOn) : t('projects.noDate');
    case 'daysLate':
      return project.daysLate === null ? '-' : t('projects.daysLate', { count: project.daysLate });
  }
}
