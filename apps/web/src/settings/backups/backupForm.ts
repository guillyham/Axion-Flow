// Configurações › Backup's forms as plain data, like emailSettingsForm.ts: what the boxes hold,
// what is wrong with them (problem codes the tab says in pt-BR, under `settings.backups.problems`
// and `settings.backups.editor.problems`), and the bodies Salvar and Testar conexão send. The
// server checks the same again (saveBackupSettingsBody and saveBackupDestinationBody of
// @rr/shared); this only catches typing slips before a round trip.
import {
  BACKUP_KEEP_COUNT_MAX,
  BACKUP_KEEP_COUNT_MIN,
  backupWeekDays,
  SFTP_HOST_KEY_PATTERN,
  type BackupDestinationKind,
  type BackupDestinationResponse,
  type BackupSettingsResponse,
  type BackupSftpAuthentication,
  type BackupWeekDay,
  type SaveBackupDestinationBody,
  type SaveBackupSettingsBody,
  type TestBackupDestinationBody,
} from '@rr/shared';

// ---------- Agenda, Manter, Incluir ----------

export type BackupSettingsDraft = {
  isEnabled: boolean;
  scheduleWeekDays: BackupWeekDay[];
  /** `HH:MM`, in the company's time zone. */
  scheduleTimeOfDay: string;
  keepBackupCount: string;
  includesDatabase: boolean;
  includesFiles: boolean;
};

export type BackupSettingsProblem =
  'no_days' | 'time_invalid' | 'keep_invalid' | 'nothing_included' | 'key_required';

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function settingsDraftFrom(saved: BackupSettingsResponse): BackupSettingsDraft {
  return {
    isEnabled: saved.isEnabled,
    scheduleWeekDays: inWeekOrder(saved.scheduleWeekDays),
    scheduleTimeOfDay: saved.scheduleTimeOfDay,
    keepBackupCount: String(saved.keepBackupCount),
    includesDatabase: saved.includesDatabase,
    includesFiles: saved.includesFiles,
  };
}

/** Monday first, the order the schedule shows and the server stores. */
export function inWeekOrder(days: readonly BackupWeekDay[]): BackupWeekDay[] {
  return backupWeekDays.filter((day) => days.includes(day));
}

function keepCountOf(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const count = Number(text);
  return count >= BACKUP_KEEP_COUNT_MIN && count <= BACKUP_KEEP_COUNT_MAX ? count : null;
}

/** `hasKey`: a public key is saved; backups cannot be switched on without one. */
export function settingsProblems(
  draft: BackupSettingsDraft,
  hasKey: boolean,
): BackupSettingsProblem[] {
  const problems: BackupSettingsProblem[] = [];
  if (draft.scheduleWeekDays.length === 0) problems.push('no_days');
  if (!CLOCK_TIME.test(draft.scheduleTimeOfDay)) problems.push('time_invalid');
  if (keepCountOf(draft.keepBackupCount) === null) problems.push('keep_invalid');
  if (!draft.includesDatabase && !draft.includesFiles) problems.push('nothing_included');
  if (draft.isEnabled && !hasKey) problems.push('key_required');
  return problems;
}

/** What Salvar sends; call only for a draft without problems. The key is left out: kept. */
export function settingsBodyFrom(draft: BackupSettingsDraft): SaveBackupSettingsBody {
  return {
    isEnabled: draft.isEnabled,
    scheduleWeekDays: inWeekOrder(draft.scheduleWeekDays),
    scheduleTimeOfDay: draft.scheduleTimeOfDay,
    keepBackupCount: keepCountOf(draft.keepBackupCount) ?? 0,
    includesDatabase: draft.includesDatabase,
    includesFiles: draft.includesFiles,
  };
}

/** Whether the boxes differ from what is saved; days picked in another order are the same days. */
export function isSettingsChanged(
  draft: BackupSettingsDraft,
  saved: BackupSettingsResponse,
): boolean {
  const ordered = { ...draft, scheduleWeekDays: inWeekOrder(draft.scheduleWeekDays) };
  return JSON.stringify(ordered) !== JSON.stringify(settingsDraftFrom(saved));
}

/**
 * What the key step's Salvar sends: the settings as saved, with the new public key. The first key
 * also switches backups on (backups design, "Running it": off only until a key is saved); a new key
 * leaves them as they were.
 */
export function keyBodyFrom(
  saved: BackupSettingsResponse,
  publicKey: string,
): SaveBackupSettingsBody {
  return {
    ...settingsBodyFrom(settingsDraftFrom(saved)),
    isEnabled: saved.publicKey === null ? true : saved.isEnabled,
    publicKey,
  };
}

// ---------- Destinations ----------

/** A destination's button: `on` (green) when saved and switched on, `off`, or `none` (not saved). */
export type DestinationState = 'on' | 'off' | 'none';

export function destinationStateOf(
  kind: BackupDestinationKind,
  destinations: readonly BackupDestinationResponse[],
): DestinationState {
  const saved = destinations.find((destination) => destination.kind === kind);
  if (!saved) return 'none';
  return saved.isEnabled ? 'on' : 'off';
}

type DraftCommon = {
  isEnabled: boolean;
  /** Typed to replace the saved secret; empty keeps it. Never trimmed: a secret is as typed. */
  newSecret: string;
};

export type S3Draft = DraftCommon & {
  kind: 's3';
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3Prefix: string;
  s3AccessKeyId: string;
};

export type SftpDraft = DraftCommon & {
  kind: 'sftp';
  sftpHost: string;
  sftpPort: string;
  sftpUsername: string;
  sftpFolder: string;
  sftpAuthentication: BackupSftpAuthentication;
  /** The server key to pin: the saved one, or one Testar conexão showed and the person trusted. */
  sftpHostKeySha256: string | null;
};

export type DestinationDraft = S3Draft | SftpDraft;

export type DestinationProblem =
  | 'endpoint_invalid'
  | 'region_missing'
  | 'region_invalid'
  | 'bucket_missing'
  | 'bucket_invalid'
  | 'access_key_missing'
  | 'access_key_invalid'
  | 'host_invalid'
  | 'port_invalid'
  | 'username_missing'
  | 'secret_missing'
  | 'secret_required'
  | 'host_key_unconfirmed';

export const USUAL_SFTP_PORT = 22;
const HOST_PATTERN = /^[A-Za-z0-9.\-:[\]]+$/;

export function destinationDraftFrom(
  kind: 's3',
  saved: BackupDestinationResponse | undefined,
): S3Draft;
export function destinationDraftFrom(
  kind: 'sftp',
  saved: BackupDestinationResponse | undefined,
): SftpDraft;
export function destinationDraftFrom(
  kind: BackupDestinationKind,
  saved: BackupDestinationResponse | undefined,
): DestinationDraft;
export function destinationDraftFrom(
  kind: BackupDestinationKind,
  saved: BackupDestinationResponse | undefined,
): DestinationDraft {
  if (kind === 's3') {
    const s3 = saved?.kind === 's3' ? saved : undefined;
    return {
      kind: 's3',
      isEnabled: s3?.isEnabled ?? true,
      newSecret: '',
      s3Endpoint: s3?.s3Endpoint ?? '',
      s3Region: s3?.s3Region ?? '',
      s3Bucket: s3?.s3Bucket ?? '',
      s3Prefix: s3?.s3Prefix ?? '',
      s3AccessKeyId: s3?.s3AccessKeyId ?? '',
    };
  }
  const sftp = saved?.kind === 'sftp' ? saved : undefined;
  return {
    kind: 'sftp',
    isEnabled: sftp?.isEnabled ?? true,
    newSecret: '',
    sftpHost: sftp?.sftpHost ?? '',
    sftpPort: String(sftp?.sftpPort ?? USUAL_SFTP_PORT),
    sftpUsername: sftp?.sftpUsername ?? '',
    sftpFolder: sftp?.sftpFolder ?? '',
    sftpAuthentication: sftp?.sftpAuthentication ?? 'password',
    sftpHostKeySha256: sftp?.sftpHostKeySha256 ?? null,
  };
}

function portNumber(port: string): number | null {
  if (!/^\d+$/.test(port.trim())) return null;
  const value = Number(port);
  return value >= 1 && value <= 65535 ? value : null;
}

function isWebAddress(text: string): boolean {
  try {
    const url = new URL(text.trim());
    const isHttp = url.protocol === 'https:' || url.protocol === 'http:';
    return isHttp && url.username === '' && url.password === '' && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/**
 * Whether a saved secret may go with these settings: the place it was typed for is unchanged
 * (the server's `sameTarget` in apps/api/src/routes/backups.ts, which answers `secret_required`).
 */
export function isSamePlace(draft: DestinationDraft, saved: BackupDestinationResponse): boolean {
  if (draft.kind === 's3') {
    return (
      saved.kind === 's3' &&
      draft.s3Endpoint.trim() === saved.s3Endpoint &&
      draft.s3Bucket.trim() === saved.s3Bucket
    );
  }
  return (
    saved.kind === 'sftp' &&
    draft.sftpHost.trim().toLowerCase() === saved.sftpHost.toLowerCase() &&
    portNumber(draft.sftpPort) === saved.sftpPort &&
    draft.sftpUsername.trim() === saved.sftpUsername &&
    draft.sftpAuthentication === saved.sftpAuthentication
  );
}

/**
 * The pin that goes with a changed SFTP host or port: the saved one when they are back to the
 * saved server, none otherwise. Another server's key was never checked.
 */
export function pinForServer(draft: SftpDraft, saved: BackupDestinationResponse | undefined) {
  if (saved?.kind !== 'sftp') return null;
  const sameServer =
    draft.sftpHost.trim().toLowerCase() === saved.sftpHost.toLowerCase() &&
    portNumber(draft.sftpPort) === saved.sftpPort;
  return sameServer ? saved.sftpHostKeySha256 : null;
}

/** A name with no spaces, as S3 regions, buckets and access key ids are. */
function wordProblem<Missing extends DestinationProblem, Invalid extends DestinationProblem>(
  value: string,
  missing: Missing,
  invalid: Invalid,
): Missing | Invalid | null {
  if (value.trim() === '') return missing;
  return /\s/.test(value.trim()) ? invalid : null;
}

function placeProblems(draft: DestinationDraft): DestinationProblem[] {
  if (draft.kind === 's3') {
    return [
      isWebAddress(draft.s3Endpoint) ? null : ('endpoint_invalid' as const),
      wordProblem(draft.s3Region, 'region_missing', 'region_invalid'),
      wordProblem(draft.s3Bucket, 'bucket_missing', 'bucket_invalid'),
      wordProblem(draft.s3AccessKeyId, 'access_key_missing', 'access_key_invalid'),
    ].filter((problem) => problem !== null);
  }
  const problems: DestinationProblem[] = [];
  if (!HOST_PATTERN.test(draft.sftpHost.trim())) problems.push('host_invalid');
  if (portNumber(draft.sftpPort) === null) problems.push('port_invalid');
  if (draft.sftpUsername.trim() === '') problems.push('username_missing');
  return problems;
}

/** What keeps Salvar from sending the form; Testar conexão needs only the place to be right. */
export function destinationProblems(
  draft: DestinationDraft,
  saved: BackupDestinationResponse | undefined,
): DestinationProblem[] {
  const problems = placeProblems(draft);
  if (draft.newSecret === '') {
    if (!saved?.hasSecret) problems.push('secret_missing');
    else if (!isSamePlace(draft, saved)) problems.push('secret_required');
  }
  if (draft.kind === 'sftp' && draft.sftpHostKeySha256 === null) {
    problems.push('host_key_unconfirmed');
  }
  return problems;
}

/** The problems that keep Testar conexão from running at all. */
export function testProblems(draft: DestinationDraft): DestinationProblem[] {
  return placeProblems(draft);
}

function placeFieldsOf(draft: DestinationDraft) {
  if (draft.kind === 's3') {
    const prefix = draft.s3Prefix.trim();
    return {
      kind: 's3' as const,
      s3Endpoint: draft.s3Endpoint.trim(),
      s3Region: draft.s3Region.trim(),
      s3Bucket: draft.s3Bucket.trim(),
      s3Prefix: prefix === '' ? null : prefix,
      s3AccessKeyId: draft.s3AccessKeyId.trim(),
    };
  }
  const folder = draft.sftpFolder.trim();
  return {
    kind: 'sftp' as const,
    sftpHost: draft.sftpHost.trim(),
    sftpPort: portNumber(draft.sftpPort) ?? 0,
    sftpUsername: draft.sftpUsername.trim(),
    sftpFolder: folder === '' ? null : folder,
    sftpAuthentication: draft.sftpAuthentication,
    sftpHostKeySha256: draft.sftpHostKeySha256,
  };
}

const secretOf = (draft: DestinationDraft) =>
  draft.newSecret === '' ? {} : { secret: draft.newSecret };

/**
 * What Salvar sends; call only for a draft without problems. No secret typed keeps the saved one.
 * `name`: there is one destination per kind, so its kind's name ("S3", "SFTP") names it.
 */
export function destinationBodyFrom(
  draft: DestinationDraft,
  name: string,
): SaveBackupDestinationBody {
  return { name, isEnabled: draft.isEnabled, ...placeFieldsOf(draft), ...secretOf(draft) };
}

/**
 * What Testar conexão sends: the form as typed, and the saved destination's id, whose saved secret
 * (for the same place) and pin the server uses when none is typed.
 */
export function destinationTestBodyFrom(
  draft: DestinationDraft,
  saved: BackupDestinationResponse | undefined,
): TestBackupDestinationBody {
  return { ...placeFieldsOf(draft), ...secretOf(draft), ...(saved ? { id: saved.id } : {}) };
}

/** Whether the boxes differ from what is saved (a typed secret counts). */
export function isDestinationChanged(
  draft: DestinationDraft,
  saved: BackupDestinationResponse | undefined,
): boolean {
  return JSON.stringify(draft) !== JSON.stringify(destinationDraftFrom(draft.kind, saved));
}

/** A fingerprint as the SFTP server's answer gives it, checked before it is offered to pin. */
export function isHostKeyFingerprint(text: string | undefined): text is string {
  return text !== undefined && SFTP_HOST_KEY_PATTERN.test(text);
}
