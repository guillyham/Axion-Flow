// The e-mail administrators get when something went wrong with backups (backups design,
// "Alerts"): a backup failed, or a copy of one still failed after its retries. One e-mail per
// failed backup and per copy given up, never per attempt. The worker sends it after the command
// that recorded the failure committed (sending is network work, never inside a command).
//
// The text is pt-BR, written here as plain strings like the API's own e-mails (the server has no
// i18next). It gives the reason in plain words from the error code and points to Configurações ›
// Backup; the stored error message is for the logs and never goes out, nor anything secret.
// Sending through the company's SMTP gateway only works when Configurações › E-mail is set up;
// otherwise nothing goes, and the top bar's "!" still tells the administrators. An alert that
// went to nobody (no e-mail set up, or no administrator with an address) leaves a warning in the
// worker's log, so whoever reads it knows nobody was told (ruling R24); never an address.
import { companies, permissionProfiles, users, type Db } from '@rr/db';
import type { BackupErrorCode, Config } from '@rr/shared';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import type {
  BackupCopyRow,
  BackupDestinationRow,
  BackupRunRow,
} from '@rr/api/src/commands/backup-overview.js';
import { sendEmail } from '@rr/api/src/mail/send-email.js';
import type { DispatcherLogger } from './outbox.js';

export type BackupAlert =
  | { kind: 'run_failed'; run: BackupRunRow }
  | {
      kind: 'copy_failed';
      run: BackupRunRow;
      destination: BackupDestinationRow;
      /** The copy as it was given up: its error code is the reason the e-mail gives. */
      copy: BackupCopyRow;
    };

export type BackupAlertDeps = {
  db: Db;
  config: Config;
  logger: Pick<DispatcherLogger, 'warn'>;
  /** Tests only: instead of the company's SMTP gateway. */
  send?: typeof sendEmail;
};

export type SendBackupAlert = (
  deps: BackupAlertDeps,
  companyId: string,
  alert: BackupAlert,
) => Promise<void>;

/** What each error code means, for a person: the e-mail's reason, and the backup-now command's. */
const ERROR_MEANINGS: Record<BackupErrorCode, string> = {
  multiple_companies:
    'O banco de dados tem mais de uma empresa, e um backup é o banco inteiro; por isso nenhum backup foi feito.',
  not_enough_space:
    'Não há espaço livre suficiente no volume de backups: é preciso o dobro do tamanho do último backup.',
  pg_dump_missing: 'Não há um pg_dump instalado tão novo quanto o servidor PostgreSQL.',
  dump_failed: 'A leitura do banco de dados falhou.',
  files_failed: 'A leitura dos arquivos enviados falhou.',
  write_failed: 'Não foi possível gravar o arquivo no volume de backups.',
  interrupted: 'O worker parou durante o backup.',
  public_key_required: 'A chave de criptografia foi removida antes de o backup começar.',
  backup_deleted: 'O backup foi excluído antes de ser copiado.',
  destination_disabled: 'O destino foi desligado antes de o backup ser copiado.',
  secret_unreadable:
    'A senha ou chave salva do destino não pode ser lida (a RR_SECRETS_KEY do servidor mudou).',
  address_not_allowed:
    'O endereço do destino não é permitido: é um endereço local ou de metadados da nuvem.',
  not_reachable: 'O destino não respondeu.',
  timeout: 'O destino demorou demais para responder.',
  authentication_failed: 'O destino recusou o login ou a chave.',
  host_key_changed: 'A chave do servidor SFTP mudou.',
  bucket_not_found: 'O bucket S3 não existe.',
  write_refused: 'O destino recusou o arquivo (permissões ou cota).',
  conditional_write_unsupported:
    'O serviço S3 não aceita gravar sem substituir (If-None-Match), que os backups usam.',
  unexpected: 'Aconteceu um erro inesperado.',
};

/** The error code as a sentence a person reads; an unknown code reads as `unexpected`. */
export function backupErrorMeaning(code: string | null): string {
  return ERROR_MEANINGS[code as BackupErrorCode] ?? ERROR_MEANINGS.unexpected;
}

const KIND_NAMES = { s3: 'S3', sftp: 'SFTP' } as const;

/**
 * E-mails `alert` to every active administrator of the company with an e-mail address. Never
 * throws: a failure to send is only logged by the caller's loop, never a reason to stop it.
 */
export async function sendBackupAlert(
  deps: BackupAlertDeps,
  companyId: string,
  alert: BackupAlert,
): Promise<void> {
  const send = deps.send ?? sendEmail;
  let recipients: string[];
  let message: { subject: string; text: string };
  try {
    recipients = await administratorAddresses(deps.db, companyId);
    message = alertMessage(alert, await timeZoneOf(deps.db, companyId));
  } catch {
    return;
  }
  const fields = { companyId, kind: alert.kind };
  if (recipients.length === 0) {
    deps.logger.warn(
      'backup alert not sent: no active administrator has an e-mail address',
      fields,
    );
    return;
  }
  const problems: string[] = [];
  for (const to of recipients) {
    try {
      const result = await send({ db: deps.db, config: deps.config }, companyId, {
        to,
        ...message,
      });
      if (!result.sent) problems.push(result.problem);
    } catch {
      // One address that fails does not keep the others from theirs.
      problems.push('unexpected');
    }
  }
  warnUnlessSent(deps, fields, problems, recipients.length);
}

/** E-mail that is off or not set up stops every address alike: said once, by its own words. */
const NOT_SET_UP = new Set(['not_configured', 'disabled']);

function warnUnlessSent(
  deps: BackupAlertDeps,
  fields: { companyId: string; kind: BackupAlert['kind'] },
  problems: string[],
  recipientCount: number,
): void {
  const [problem] = problems;
  if (problem === undefined) return;
  if (problems.length < recipientCount) {
    deps.logger.warn('backup alert not sent to every administrator', {
      ...fields,
      notSentCount: problems.length,
      problem,
    });
  } else if (NOT_SET_UP.has(problem)) {
    deps.logger.warn('backup alert not sent: e-mail is not set up', { ...fields, problem });
  } else {
    deps.logger.warn('backup alert not sent', { ...fields, problem });
  }
}

/**
 * The addresses of the company's administrators who can act on it: the built-in Administrador
 * profile (as visibility.ts reads "administrator"), active, people (not integration bots), and
 * not the installer's setup account, which manages only people.
 */
async function administratorAddresses(db: Db, companyId: string): Promise<string[]> {
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .innerJoin(permissionProfiles, eq(permissionProfiles.id, users.profileId))
    .where(
      and(
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
        eq(users.isSetupAccount, false),
        eq(permissionProfiles.builtInRole, 'admin'),
        isNotNull(users.email),
        ne(users.email, ''),
      ),
    );
  return rows.map((row) => row.email!);
}

async function timeZoneOf(db: Db, companyId: string): Promise<string> {
  const [company] = await db
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, companyId));
  return company?.timezone ?? 'UTC';
}

function alertMessage(alert: BackupAlert, timeZone: string): { subject: string; text: string } {
  const when = localDateTime(alert.run.startedAt ?? alert.run.createdAt, timeZone);
  if (alert.kind === 'run_failed') {
    return {
      subject: 'Axion Flow: o backup falhou',
      text:
        `O backup de ${when} falhou.\n` +
        `Motivo: ${backupErrorMeaning(alert.run.errorCode)}\n\n` +
        'Veja os detalhes e faça um novo backup em Configurações › Backup.',
    };
  }
  const { destination, copy } = alert;
  return {
    subject: `Axion Flow: a cópia do backup para ${destination.name} falhou`,
    text:
      `O backup de ${when} foi feito, mas a cópia para "${destination.name}" ` +
      `(${KIND_NAMES[destination.kind]}) falhou depois de ${copy.attemptCount} tentativa(s).\n` +
      `Motivo: ${backupErrorMeaning(copy.errorCode)}\n\n` +
      'O backup continua guardado neste servidor. Veja os detalhes em Configurações › Backup.',
  };
}

/** `13/12/2026 02:30` in the company's time zone. */
function localDateTime(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}
