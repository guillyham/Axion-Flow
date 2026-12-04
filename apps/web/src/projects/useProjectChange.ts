// One change to a project from its Configurações tab (PATCH /projects/:id), and the reloads that
// follow it: the project's page, Todos os projetos and the project pickers.
import type { UpdateProjectBody } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { keys } from '../queries.js';

export function useProjectChange(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: UpdateProjectBody) => api.updateProject(projectId, changes),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.projectPages });
      await queryClient.invalidateQueries({ queryKey: keys.projects });
    },
  });
}
