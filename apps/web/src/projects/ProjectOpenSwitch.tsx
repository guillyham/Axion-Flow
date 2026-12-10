// The Aberto cell of Todos os projetos (and of a client's page): a switch, on while the project is
// open (owner request 2026-12-10). Flipping it closes or reopens the project right there, with the
// request Configurações sends (PATCH /projects/:id, the `projects.update` command and its
// `project.updated` event), so closing dates it and reopening clears the date the same way.
// The lists show the change at once; if the server refuses, they go back and the cell says why.
//
// Only people with the "clientes e projetos" switch get a working one (the server checks the same
// switch); everyone else sees the state on a disabled switch. Configurações asks before closing;
// here the switch is the answer and flipping it back undoes it.
import type { ProjectSummaryPage, ProjectSummaryResponse } from '@rr/shared';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Toggle } from '../components/Toggle.js';
import { keys } from '../queries.js';

/** Every cached page of the project lists (Todos os projetos and the clients' pages). */
const PROJECT_LISTS: QueryKey = [...keys.projectPages, 'list'];

type ListSnapshot = [QueryKey, ProjectSummaryPage | undefined][];

/** The project as the lists show it once it is open or closed: closing dates it today. */
function withOpenState(row: ProjectSummaryResponse, isOpen: boolean): ProjectSummaryResponse {
  if (isOpen) return { ...row, isClosed: false, closedAt: null, daysLate: null };
  return { ...row, isClosed: true, closedAt: new Date().toISOString(), daysLate: null };
}

function useProjectOpenChange(project: ProjectSummaryResponse) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (isOpen: boolean) => api.updateProject(project.id, { isClosed: !isOpen }),
    onMutate: async (isOpen): Promise<ListSnapshot> => {
      // A list request already on its way would bring the old state back over this one.
      await queryClient.cancelQueries({ queryKey: PROJECT_LISTS });
      const before = queryClient.getQueriesData<ProjectSummaryPage>({ queryKey: PROJECT_LISTS });
      queryClient.setQueriesData<ProjectSummaryPage>({ queryKey: PROJECT_LISTS }, (page) =>
        page === undefined
          ? page
          : {
              ...page,
              items: page.items.map((row) =>
                row.id === project.id ? withOpenState(row, isOpen) : row,
              ),
            },
      );
      return before;
    },
    onError: (_error, _isOpen, before) => {
      for (const [key, page] of before ?? []) queryClient.setQueryData(key, page);
    },
    // Right or refused, the lists, the project's page and the pickers read the server again:
    // a filter by Aberto or a sort by it puts the row where it now belongs.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.projectPages });
      await queryClient.invalidateQueries({ queryKey: keys.projects });
    },
  });
}

export function ProjectOpenSwitch({
  project,
  canEdit,
}: {
  project: ProjectSummaryResponse;
  /** The person has the "clientes e projetos" switch. */
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const change = useProjectOpenChange(project);
  const isOpen = !project.isClosed;
  const label = t('projects.openSwitch.label', { name: project.name });

  return (
    <div className="project-open-switch">
      <Toggle
        checked={isOpen}
        disabled={!canEdit}
        ariaLabel={label}
        title={canEdit ? undefined : t('projects.openSwitch.readOnly')}
        onChange={(nextIsOpen) => {
          change.reset();
          change.mutate(nextIsOpen);
        }}
      />
      {change.isError && (
        <p className="error-text project-open-switch__error" role="alert">
          {t(
            change.variables
              ? 'projects.openSwitch.reopenFailed'
              : 'projects.openSwitch.closeFailed',
            {
              name: project.name,
              message: change.error.message,
            },
          )}
        </p>
      )}
    </div>
  );
}
