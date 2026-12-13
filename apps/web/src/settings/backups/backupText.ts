// How Configurações › Backup puts a backup into words: when it was made, what is in it, how each
// copy went, and why something failed, in pt-BR. Every error code the server may send has its own
// sentence (`settings.backups.errors.<code>`); a code this screen does not know yet gets a general
// one instead of a raw code.
import {
  backupErrorCodes,
  type BackupDestinationResponse,
  type BackupRunResponse,
} from '@rr/shared';
import type { TFunction } from 'i18next';

/** `13/12/2026 02:30`, in the browser's time zone. */
export function backupWhenText(iso: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((piece) => piece.type === type)?.value ?? '';
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;
}

/** When a backup was made: when it started, or when it was asked for while it waits. */
export function runWhenText(run: BackupRunResponse): string {
  return backupWhenText(run.startedAt ?? run.createdAt);
}

export function contentsText(t: TFunction, run: BackupRunResponse): string {
  if (run.includesDatabase && run.includesFiles) return t('settings.backups.contents.both');
  return run.includesDatabase
    ? t('settings.backups.contents.database')
    : t('settings.backups.contents.files');
}

export function backupErrorText(t: TFunction, code: string | null): string {
  const isKnown = (backupErrorCodes as readonly string[]).includes(code ?? '');
  return t(isKnown ? `settings.backups.errors.${code}` : 'settings.backups.errors.unknown');
}

/** "S3: ok", "SFTP: falhou" for each copy of the backup; a removed destination says so. */
export function copyTexts(
  t: TFunction,
  run: BackupRunResponse,
  destinations: readonly BackupDestinationResponse[],
): { destinationId: string; name: string; text: string; failure: string | null }[] {
  return run.copies.map((copy) => {
    const destination = destinations.find((each) => each.id === copy.destinationId);
    const name = destination
      ? t(`settings.backups.destinations.${destination.kind}`)
      : t('settings.backups.removedDestination');
    return {
      destinationId: copy.destinationId,
      name,
      text: t('settings.backups.copy', {
        destination: name,
        status: t(`settings.backups.copyStatus.${copy.status}`),
      }),
      failure: copy.status === 'failed' ? backupErrorText(t, copy.errorCode) : null,
    };
  });
}
