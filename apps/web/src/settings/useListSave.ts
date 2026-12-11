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
 * sentence. The last four are who may put whom in a team: only an Administrador joins a team
 * themself, adding anybody needs administering every board and project the team opens, nobody whose
 * permissions reach only their team adds people to it, and nobody lets someone else's reach people
 * they do not reach themself.
 */
const PEOPLE_REFUSALS = [
  'last_administrator',
  'not_setup_account',
  'setup_account_in_use',
  'cannot_deactivate_self',
  'cannot_add_self_to_team',
  'team_opens_unadministered_work',
  'team_widens_own_reach',
  'team_widens_others_reach',
] as const;

/** What to tell the person when a save failed. */
export function saveErrorText(t: TFunction, error: Error): string {
  if (!(error instanceof ApiError)) return t('settings.saveFailed', { message: error.message });
  const refusal = PEOPLE_REFUSALS.find((code) => code === error.code);
  if (refusal) return t(`settings.users.errors.${refusal}`);
  if (error.status === 409) return t(takenKey(error.details));
  return t('settings.saveFailed', { message: error.message });
}

/** A person's username or email taken (`details.field`), or a list item's name. */
function takenKey(details: unknown): string {
  const field = (details as { field?: unknown } | undefined)?.field;
  if (field === 'username') return 'settings.users.errors.usernameTaken';
  if (field === 'email') return 'settings.users.errors.emailTaken';
  return 'settings.nameTaken';
}
