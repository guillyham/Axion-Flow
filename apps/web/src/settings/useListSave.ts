// A save in the Configurações panel: one request, then the lists that show it are read again, so
// every screen (pickers, cards, the task screen) shows the change. A name another item has
// already is the one refusal people can fix themselves, so it gets its own message.
import { useMutation, useQueryClient, type QueryFilters } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { ApiError } from '../api.js';

export function useListSave<TInput, TResult>(
  save: (input: TInput) => Promise<TResult>,
  refresh: readonly QueryFilters[],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    onSuccess: () => {
      for (const filters of refresh) void queryClient.invalidateQueries(filters);
    },
  });
}

/**
 * The refusals of Usuários and Equipes people can understand and act on, each with its own
 * sentence. `team_opens_hidden_work`: putting somebody in a team that opens boards or projects
 * the person saving does not see, which only an Administrador may do.
 */
const PEOPLE_REFUSALS = [
  'last_administrator',
  'cannot_deactivate_self',
  'team_opens_hidden_work',
] as const;

/** What to tell the person when a save failed. */
export function saveErrorText(t: TFunction, error: Error): string {
  if (!(error instanceof ApiError)) return t('settings.saveFailed', { message: error.message });
  if (error.status === 409) return t(takenKey(error.details));
  const refusal = PEOPLE_REFUSALS.find((code) => code === error.code);
  if (refusal) return t(`settings.users.errors.${refusal}`);
  return t('settings.saveFailed', { message: error.message });
}

/** A person's username or email taken (`details.field`), or a list item's name. */
function takenKey(details: unknown): string {
  const field = (details as { field?: unknown } | undefined)?.field;
  if (field === 'username') return 'settings.users.errors.usernameTaken';
  if (field === 'email') return 'settings.users.errors.emailTaken';
  return 'settings.nameTaken';
}
