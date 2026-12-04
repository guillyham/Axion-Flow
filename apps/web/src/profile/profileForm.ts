// Meu perfil's form as plain data: the draft the boxes hold, what to send when Salvar is pressed
// (only what changed; an emptied box clears its field), and the checks Redefinir senha makes
// before asking the server.
import { PASSWORD_MIN_LENGTH, type MyProfileResponse, type UpdateMyProfileBody } from '@rr/shared';

/** The profile fields both forms edit (Meu perfil, and Usuários for admins). Empty text: none. */
export type ProfileFieldsDraft = {
  /** An IANA name; empty: the company's. */
  timeZone: string;
};

export type ProfileDraft = ProfileFieldsDraft & {
  name: string;
  email: string;
  locale: MyProfileResponse['locale'];
};

type SavedProfileFields = Pick<MyProfileResponse, 'timeZone'>;

export function profileFieldsDraftOf(saved: SavedProfileFields): ProfileFieldsDraft {
  return { timeZone: saved.timeZone ?? '' };
}

export function profileDraftOf(saved: MyProfileResponse): ProfileDraft {
  return {
    name: saved.name,
    email: saved.email ?? '',
    locale: saved.locale,
    ...profileFieldsDraftOf(saved),
  };
}

/** A text box's value as the API takes it: trimmed, and null when nothing is left. */
function textOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

type ProfileFieldChanges = Pick<UpdateMyProfileBody, 'timeZone'>;

/** The profile fields that differ from the saved ones, as `PATCH` bodies send them. */
export function profileFieldChanges(
  saved: SavedProfileFields,
  draft: ProfileFieldsDraft,
): ProfileFieldChanges {
  const changes: ProfileFieldChanges = {};
  const timeZone = textOrNull(draft.timeZone);
  if (timeZone !== saved.timeZone) changes.timeZone = timeZone;
  return changes;
}

/** Everything Meu perfil's Salvar sends: the changed fields only, `{}` when nothing changed. */
export function profileChanges(saved: MyProfileResponse, draft: ProfileDraft): UpdateMyProfileBody {
  const changes: UpdateMyProfileBody = profileFieldChanges(saved, draft);
  const name = draft.name.trim();
  if (name !== saved.name) changes.name = name;
  const email = textOrNull(draft.email);
  if (email !== saved.email) changes.email = email;
  if (draft.locale !== saved.locale) changes.locale = draft.locale;
  return changes;
}

export type PasswordDraft = { current: string; next: string; again: string };
export type PasswordProblem = 'currentMissing' | 'tooShort' | 'mismatch';

/** What stops Redefinir senha from being sent, or null when it can go. */
export function passwordProblem(draft: PasswordDraft): PasswordProblem | null {
  if (draft.current === '') return 'currentMissing';
  if (draft.next.length < PASSWORD_MIN_LENGTH) return 'tooShort';
  if (draft.next !== draft.again) return 'mismatch';
  return null;
}
