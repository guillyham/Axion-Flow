// What Perfis de permissão tells the person when the server refuses a change (spec §23): the
// refusals people can understand and fix get their own sentence; anything else, the message.
import type { TFunction } from 'i18next';
import { ApiError } from '../api.js';

const KNOWN_REFUSALS = [
  'conflict',
  'profile_locked',
  'profile_in_use',
  'last_administrator',
  'own_profile_lockout',
  'forbidden',
] as const;

export function profileErrorText(t: TFunction, error: Error): string {
  if (error instanceof ApiError) {
    const known = KNOWN_REFUSALS.find((code) => code === error.code);
    if (known) return t(`perfis.errors.${known}`);
  }
  return t('perfis.errors.other', { message: error.message });
}
