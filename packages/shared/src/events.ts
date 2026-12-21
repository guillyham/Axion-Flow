// The event catalogue: every event type the system can write, with the shape of its payload.
//
// The `events` table is permanent history. Sprint charts and reports are rebuilt from these
// payloads later, so the rules are strict:
//
// - `*.created`: `{ after }` holds every field of the new entity.
// - `*.updated`: `{ before, after }` hold ONLY the fields that changed, the same fields on both
//   sides, with the value before and the value after. An update that changes nothing emits nothing.
// - Other events (`task.moved`, …) carry both sides of whatever they change, by name.
// - Payloads are plain JSON: dates are ISO 8601 UTC strings (`date.toISOString()`), a cleared
//   field is `null`.
// - Unknown fields are rejected, so a typo or a secret (a password hash, a token) cannot slip
//   into the history. A new field means a change to this file.
// - `entityType` is the part of the event type before the dot and `entityId` is that entity's id
//   (`board.stage_created` belongs to the board; the stage id is in the payload).
// - Once a type has been written to a real database its schema may only grow optional fields:
//   old rows are never rewritten.
import { z } from 'zod';
import { actorRoles, type Actor } from './actor.js';
import {
  boardAutomationMissingEstimatePolicies,
  boardAutomationRunOutcomes,
  boardAutomationSkipReasons,
  boardAutomationTargetModes,
  BOARD_AUTOMATION_NAME_MAX,
  BOARD_NAME_STEM_MAX,
  PLANNED_ESTIMATE_MINUTES_MAX,
} from './schemas/board-automation.js';
import {
  personalAutomationActionKinds,
  personalAutomationBody,
  personalAutomationRunOutcomes,
  personalAutomationSkipReasons,
} from './schemas/personal-automation.js';
import {
  CARD_FIELDS,
  DESCRIPTION_AUTOSAVE_MINUTES,
  FORMER_TASK_OPENING_PLACES,
  MAX_CARD_FIELD_BOARDS,
  MAX_OPEN_DONE_STAGES,
  MAX_SCREEN_TABS,
  MAX_TASK_TABS,
  screenTabPathSchema,
  TASK_OPENING_CHOICES,
  PRIORITY_ON_PLAY_CHOICES,
  TAB_MIDDLE_CLICK_CHOICES,
  THEME_NAMES,
} from './preferences.js';
import { stageTimeBehaviours } from './schemas/board.js';
import { ORGANIZE_ORDER_MAX, URGENT_ORGANIZE_ENTRY } from './schemas/stage-organize.js';
import { REQUIREMENT_TEXT_MAX_LENGTH, EXTENSION_MAX_LENGTH } from './schemas/column-rule.js';
import { clientSortKeys } from './schemas/client-pages.js';
import { projectSortKeys } from './schemas/project-pages.js';
import {
  ATTACHMENT_NAME_MAX,
  MAX_ATTACHMENT_BYTES,
  MAX_COMMENT_ATTACHMENTS,
} from './schemas/attachment.js';
import { COMMENT_BODY_MAX, MAX_COMMENT_MENTIONS } from './schemas/comment.js';
import {
  builtInRoles,
  KEYS_REPLACED_BY_REACHES,
  permissionKeyList,
  reachList,
} from './permissions.js';
import { errorGroupStatuses } from './schemas/error-report.js';
import {
  CUSTOM_REPORT_DESCRIPTION_MAX,
  CUSTOM_REPORT_NAME_MAX,
  CUSTOM_REPORT_SQL_MAX,
  customReportRunOutcomes,
} from './schemas/custom-report.js';
import {
  EMAIL_ADDRESS_MAX,
  SENDER_NAME_MAX,
  SMTP_HOST_MAX,
  SMTP_USERNAME_MAX,
  smtpSecurities,
} from './schemas/email-settings.js';
import {
  BACKUP_DESTINATION_NAME_MAX,
  BACKUP_ERROR_MESSAGE_MAX,
  BACKUP_FILE_NAME_MAX,
  BACKUP_KEEP_COUNT_MAX,
  BACKUP_KEEP_COUNT_MIN,
  BACKUP_PUBLIC_KEY_MAX,
  backupDeleteReasons,
  backupDestinationKinds,
  backupErrorCodes,
  backupRunTriggers,
  backupSftpAuthentications,
  backupWeekDays,
  S3_ACCESS_KEY_ID_MAX,
  S3_BUCKET_MAX,
  S3_ENDPOINT_MAX,
  S3_PREFIX_MAX,
  S3_REGION_MAX,
  SFTP_FOLDER_MAX,
  SFTP_HOST_KEY_MAX,
  SFTP_HOST_MAX,
  SFTP_USERNAME_MAX,
} from './schemas/backups.js';
import { notificationKinds } from './schemas/notification.js';
import { JUSTIFICATION_REASON_MAX } from './schemas/justification-reason.js';
import { TASK_SHARE_NOTE_MAX } from './schemas/task-share.js';
import { characterCount } from './text.js';
import { TIME_OFF_NOTE_MAX, workDayInput } from './schemas/work-schedule.js';
import { APP_LOCALES } from './schemas/profile.js';
import { MAX_TASK_PRIORITIES } from './schemas/task-priorities.js';
import { imageCommentAnchor } from './schemas/comment.js';
import { PROFILE_DESCRIPTION_MAX } from './schemas/permission-profile.js';
import {
  REOPEN_NOTE_MAX,
  reopenReasons,
  TASK_DESCRIPTION_MAX,
  TASK_TYPE_SHORT_NAME_MAX,
  taskTypeWorkKinds,
} from './schemas/task.js';
import {
  MAX_ENTRY_SECONDS,
  TIME_NOTE_MAX,
  timeEntrySources,
  timerStopReasons,
} from './schemas/time.js';

const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'must be a ULID');
/**
 * Text of `min` to `max` characters as PostgreSQL counts them (code points, so 👍🏽 is two), not the
 * UTF-16 units of zod's `.max()`: the same limit the request schemas check (text.ts).
 */
function text(max: number, min = 1) {
  return z
    .string()
    .min(min)
    .refine((value) => characterCount(value) <= max, `At most ${max} characters`);
}

const name = text(255);
/** Cargo's and Telefone's longest, while Meu perfil had them (migrations 0037 to 0038). */
const PROFILE_JOB_TITLE_MAX_BEFORE_0038 = 100;
const PROFILE_PHONE_NUMBER_MAX_BEFORE_0038 = 40;
const isoDateTime = z.iso.datetime();
/** A calendar day, `YYYY-MM-DD`. */
const day = z.iso.date();
/** A duration of time worked, in whole seconds; negative removes time. */
const entrySeconds = z.number().int().min(-MAX_ENTRY_SECONDS).max(MAX_ENTRY_SECONDS);
/**
 * The seconds of a time entry that was added. Time typed by hand is capped at a day when it is
 * entered (`schemas/time.ts`); Runrun.it's imported totals can be longer.
 */
const recordedSeconds = z.number().int();
/** The e-mail gateway's fields as its event records them: everything but the password. */
const emailSettingsFields = z
  .strictObject({
    isEnabled: z.boolean(),
    host: text(SMTP_HOST_MAX),
    port: z.number().int().min(1).max(65535),
    security: z.enum(smtpSecurities),
    username: text(SMTP_USERNAME_MAX).nullable(),
    senderName: text(SENDER_NAME_MAX),
    senderAddress: text(EMAIL_ADDRESS_MAX),
    replyToAddress: text(EMAIL_ADDRESS_MAX).nullable(),
  })
  .partial();
/** Whether a secret changed, never its value. */
const secretChange = z.enum(['unchanged', 'changed', 'removed']);
/** The backup schedule's fields as its event records them: all but the public key. */
const backupSettingsFields = z
  .strictObject({
    isEnabled: z.boolean(),
    scheduleWeekDays: z.array(z.enum(backupWeekDays)),
    /** `HH:MM`, in the company's time zone. */
    scheduleTimeOfDay: z.string().regex(/^\d{2}:\d{2}$/),
    keepBackupCount: z.number().int().min(BACKUP_KEEP_COUNT_MIN).max(BACKUP_KEEP_COUNT_MAX),
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
  })
  .partial();
/** A backup destination's fields as its events record them: everything but the secret. */
const backupDestinationFields = {
  name: text(BACKUP_DESTINATION_NAME_MAX),
  isEnabled: z.boolean(),
  s3Endpoint: text(S3_ENDPOINT_MAX).nullable(),
  s3Region: text(S3_REGION_MAX).nullable(),
  s3Bucket: text(S3_BUCKET_MAX).nullable(),
  s3Prefix: text(S3_PREFIX_MAX).nullable(),
  s3AccessKeyId: text(S3_ACCESS_KEY_ID_MAX).nullable(),
  sftpHost: text(SFTP_HOST_MAX).nullable(),
  sftpPort: z.number().int().min(1).max(65535).nullable(),
  sftpUsername: text(SFTP_USERNAME_MAX).nullable(),
  sftpFolder: text(SFTP_FOLDER_MAX).nullable(),
  sftpAuthentication: z.enum(backupSftpAuthentications).nullable(),
  sftpHostKeySha256: text(SFTP_HOST_KEY_MAX).nullable(),
};
const backupErrorCode = z.enum(backupErrorCodes);
const backupErrorMessage = text(BACKUP_ERROR_MESSAGE_MAX);
const backupFileName = text(BACKUP_FILE_NAME_MAX);
/** One side of a comment copied to the main task: the comment and its task. */
const commentRef = z.strictObject({ commentId: id, taskId: id });
/** A position key (`positionBetween`). */
const position = z.string().min(1).max(64);

/** One weekday of a work schedule, as `user.work_schedule_set` stores it. */
const workDayEvent = workDayInput;
/** A period of time off: its days (inclusive) and the optional note. */
const timeOffFields = { startsOn: day, endsOn: day, note: text(TIME_OFF_NOTE_MAX).nullable() };
const holidayFields = {
  name: text(200, 1),
  holidayOn: day,
  isAnnual: z.boolean(),
  userId: id.nullable(),
};

/** A board rule "Criar em outro quadro", as its events carry it. */
const boardAutomationFields = {
  name: text(BOARD_AUTOMATION_NAME_MAX),
  isEnabled: z.boolean(),
  triggerStageId: id,
  taskTypeId: id.nullable(),
  targetMode: z.enum(boardAutomationTargetModes),
  targetNameStem: text(BOARD_NAME_STEM_MAX).nullable(),
  targetBoardId: id.nullable(),
  createdTypeId: id,
  missingEstimatePolicy: z.enum(boardAutomationMissingEstimatePolicies),
  savedBy: id,
};

/** A saved custom report as its events carry it: the SQL in full, so its history shows what ran. */
const customReportFields = {
  name: text(CUSTOM_REPORT_NAME_MAX),
  description: text(CUSTOM_REPORT_DESCRIPTION_MAX, 0),
  sql: z.string().min(1).max(CUSTOM_REPORT_SQL_MAX),
};

type Fields = Record<string, z.ZodType>;

/** `{ after }` with every field of the new entity. `extra` fields sit beside `after`. */
function created<F extends Fields, X extends Fields = {}>(fields: F, extra?: X) {
  return z.strictObject({ ...(extra ?? ({} as X)), after: z.strictObject(fields) });
}

/** `{ before, after }` with only the changed fields: at least one, the same ones on both sides. */
function updated<F extends Fields, X extends Fields = {}>(fields: F, extra?: X) {
  const changed = z.strictObject(fields).partial();
  return z.strictObject({ ...(extra ?? ({} as X)), before: changed, after: changed }).refine(
    (payload: unknown) => {
      const sides = payload as { before: Record<string, unknown>; after: Record<string, unknown> };
      const before = presentKeys(sides.before);
      const after = presentKeys(sides.after);
      return after.length > 0 && before.join() === after.join();
    },
    { error: '`before` and `after` must hold the same changed fields, at least one' },
  );
}

function presentKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
}

/** A client's fields. `code` (Runrun.it's "Código") came with migration 0034; older rows have none. */
const clientFields = { name, isActive: z.boolean(), code: z.string().nullable().optional() };

/**
 * A project's fields. Those after `isClosed` came with the project pages (migration 0034): older
 * rows have none of them.
 */
const projectFields = {
  clientId: id,
  name,
  isClosed: z.boolean(),
  closedAt: isoDateTime.nullable().optional(),
  description: text(TASK_DESCRIPTION_MAX, 0).nullable().optional(),
  startsOn: day.nullable().optional(),
  desiredDueOn: day.nullable().optional(),
  isVisibleToEveryone: z.boolean().optional(),
  /** Who sees it while it is not visible to everyone (migration 0041), sorted; older rows lack them. */
  viewerUserIds: z.array(id).optional(),
  viewerTeamIds: z.array(id).optional(),
};

/**
 * A switch of a profile: one of the catalogue, or one reaches replaced (older profiles hold it).
 */
const profileGrantKey = z.union([z.enum(permissionKeyList), z.enum(KEYS_REPLACED_BY_REACHES)]);

/**
 * What can change on a permission profile (spec §23). `grants`: the switches that are on, sorted.
 */
const profileEditableFields = {
  name,
  description: text(PROFILE_DESCRIPTION_MAX, 0),
  grants: z.array(profileGrantKey),
  /**
   * How far each switch with a reach goes (`reachList`), the whole set. Added with reaches:
   * present when there is any to tell, absent from older events.
   */
  reaches: z.partialRecord(z.enum(permissionKeyList), z.enum(reachList)).optional(),
};

/** Every field of a new profile. */
const profileFields = {
  ...profileEditableFields,
  builtInRole: z.enum(builtInRoles).nullable(),
  isReadOnly: z.boolean().optional(),
};

/** Every field of a tag (spec §20). */
const tagFields = { name, color: z.string().min(1).max(32).nullable(), isArchived: z.boolean() };

const justificationReasonFields = {
  name: text(JUSTIFICATION_REASON_MAX),
  position: z.number().int().positive(),
  isArchived: z.boolean(),
};

/** The stage fields `board.stage_updated` can change. `isAborted` was added with A8. */
const stageEditableFields = {
  name,
  position,
  timeBehaviour: z.enum(stageTimeBehaviours),
  isAborted: z.boolean(),
  /** Organizar coluna's "Automático" (2026-12-09): entering tasks go to their place in the order. */
  isOrganizedAutomatically: z.boolean(),
};

/** Older stage rows (before A8) have no `isAborted`: such a stage was not aborted. */
const stageFields = {
  ...stageEditableFields,
  isAborted: stageEditableFields.isAborted.optional(),
  /** Stage rows from before 2026-12-09 have none: such a stage was not automatic. */
  isOrganizedAutomatically: stageEditableFields.isOrganizedAutomatically.optional(),
  isFixed: z.boolean(),
};

/** A board order, first to last: `urgent` and task type ids (Organizar coluna). */
const organizeOrder = z
  .array(z.union([z.literal(URGENT_ORGANIZE_ENTRY), id]))
  .max(ORGANIZE_ORDER_MAX);

/** One item of a task's chain, as the events name it. */
const chainItem = z.strictObject({
  id,
  typeId: id,
  title: text(500).optional(),
  maxDurationMinutes: z.number().int().positive().nullable(),
  /** Who the step's task goes to when created: the person Planejamento picked (2026-12-03). */
  plannedAssigneeId: id.optional(),
  /** Contínua: its task is created as Contínua (2026-12-10); absent on older events and when not. */
  isOngoing: z.literal(true).optional(),
});

/** A person named in a snapshot: the id, and the name at that moment. */
const personAtTheTime = z.strictObject({ userId: id, name: text(255, 0) });

/** What `task.deleted` keeps of a task, by name, for reading the history without the row. */
const taskSnapshot = z.strictObject({
  title: text(500),
  boardName: name,
  stageName: name,
  projectName: name.nullable(),
  typeName: name.nullable(),
  assignees: z.array(personAtTheTime),
  createdBy: personAtTheTime.nullable(),
  createdAt: isoDateTime,
  commentsDeleted: z.number().int().min(0),
  attachmentsDeleted: z.number().int().min(0),
});

/** One rule of a board, as `board.chain_rules_set` names it: the trigger type and its chain. */
const chainRule = z.strictObject({
  triggerTypeId: id,
  followups: z.array(
    z.strictObject({ typeId: id, maxDurationMinutes: z.number().int().positive().nullable() }),
  ),
});

/**
 * What a column rule requires, as the events name it (`board.column_rule_*`,
 * `task.column_rules_bypassed`): its kind and, for an attachment, the extensions (".sql").
 */
const columnRuleRequirement = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('attachment_extension'),
    extensions: z.array(z.string().min(2).max(EXTENSION_MAX_LENGTH)),
  }),
  z.strictObject({
    kind: z.literal('description_text'),
    text: z.string().min(1).max(REQUIREMENT_TEXT_MAX_LENGTH),
  }),
]);

/** Every field of a column rule: its column, what it requires, and its types (null: every type). */
const columnRuleFields = {
  stageId: id,
  requirement: columnRuleRequirement,
  taskTypeIds: z.array(id).nullable(),
};

/** The task type fields the Runrun.it importer brings, and so may change on a re-import. */
const importedTaskTypeFields = {
  name,
  color: z.string().min(1).max(32).nullable(),
  isHidden: z.boolean(),
  standardEffortMinutes: z.number().int().nonnegative().nullable(),
  isDefault: z.boolean(),
};

/** Every field of a task type. */
const taskTypeFields = {
  ...importedTaskTypeFields,
  shortName: text(TASK_TYPE_SHORT_NAME_MAX).nullable(),
  isChainable: z.boolean(),
  /** Added 2026-12-03; types created before have no kind, and their events no field. */
  workKind: z.enum(taskTypeWorkKinds).nullable().optional(),
};

/** Where an imported entity came from: the other system and its id there. */
const importedFrom = { source: z.literal('runrunit'), externalId: z.string().min(1).max(191) };

/**
 * An entity the Runrun.it importer created or changed (spec §10). Created: `before` is null and
 * `after` holds every field of `createdFields`. Changed: `before` and `after` hold only the changed
 * fields of `updatableFields`, as in `*.updated`. An entity that did not change emits nothing.
 */
function imported<C extends Fields, U extends Fields, X extends Fields = {}>(
  createdFields: C,
  updatableFields: U,
  extra?: X,
) {
  const sides = { ...(extra ?? ({} as X)), ...importedFrom };
  return z.union([
    created(createdFields, { ...sides, before: z.null() }),
    updated(updatableFields, sides),
  ]);
}

/** Every field of a person the Runrun.it importer creates. */
const importedUserFields = {
  username: z.string().min(1).max(64),
  email: z.string().min(1).max(255).nullable(),
  name,
  role: z.enum(actorRoles),
  /** Came with permission profiles: older rows have none. */
  profileId: id.optional(),
  isActive: z.boolean(),
  locale: z.string().min(1).max(16),
};

/**
 * One side of the change that brings a rehired former person back: always the active flag (off
 * before, on after), and whichever of email, name, role and profile changed with it.
 */
function rehiredSide(isActive: boolean) {
  return z.strictObject({
    email: importedUserFields.email.optional(),
    name: name.optional(),
    role: importedUserFields.role.optional(),
    profileId: id.optional(),
    isActive: z.literal(isActive),
  });
}

/** The task fields `task.updated` can change. */
const taskEditableFields = {
  title: text(500),
  projectId: id.nullable(),
  typeId: id.nullable(),
  desiredStartAt: isoDateTime.nullable(),
  desiredDueAt: isoDateTime.nullable(),
  isUrgent: z.boolean(),
  description: text(TASK_DESCRIPTION_MAX, 0).nullable(),
  // Added with estimates: an `estimateMinutes` and `isOngoing` are never set together.
  estimateMinutes: z.number().int().positive().nullable(),
  isOngoing: z.boolean(),
};

/** The fields added after tasks were first written: older created and imported rows lack them. */
const laterTaskFields = {
  estimateMinutes: taskEditableFields.estimateMinutes.optional(),
  isOngoing: taskEditableFields.isOngoing.optional(),
};

/** The task fields the Runrun.it importer brings, and so may change on a re-import. */
const importedTaskFields = {
  ...taskEditableFields,
  boardId: id,
  stageId: id,
  position,
  isClosed: z.boolean(),
  assigneeIds: z.array(id),
  /** Set on a re-import when the creator was imported only later (a former person, say). */
  createdBy: id.nullable(),
  /**
   * Runrun.it's `start_date` and `close_date`, kept since migration 0036: older rows lack them,
   * and their tasks get them in a `task.imported` update on the next run.
   */
  runrunitStartedAt: isoDateTime.nullable().optional(),
  runrunitClosedAt: isoDateTime.nullable().optional(),
};

export const eventPayloads = {
  'webhook.created': created({
    name,
    botUserId: id,
    eventTypes: z.array(z.string()),
    isActive: z.boolean(),
    destinationHash: z.string().length(64),
  }),
  'webhook.updated': updated(
    {
      name,
      botUserId: id,
      eventTypes: z.array(z.string()),
      isActive: z.boolean(),
      destinationHash: z.string().length(64),
    },
    // A URL change made a new signing secret (never the secret itself).
    { signingSecretRotated: z.literal(true).optional() },
  ),
  'webhook.delivery_queued': z.strictObject({ deliveryId: id, eventId: id }),
  'webhook.delivery_updated': updated(
    {
      status: z.enum(['queued', 'sending', 'succeeded', 'failed', 'skipped']),
      attempts: z.number().int().min(0),
      cycleAttempts: z.number().int().min(0),
      lastStatusCode: z.number().int().nullable(),
      lastError: text(500, 0).nullable(),
    },
    { deliveryId: id, eventId: id },
  ),
  'webhook.delivery_retried': z.strictObject({ deliveryId: id, eventId: id }),
  'company.created': created({ name, timezone: z.string().min(1).max(64) }),
  /** So far only from cleaning stored text (apps/api/src/maintenance/clean-stored-text.ts). */
  'company.updated': updated({ name }),
  'company.holiday_added': created(holidayFields, { holidayId: id }),
  'company.holiday_updated': updated(holidayFields, { holidayId: id }),
  'company.holiday_removed': z.strictObject({
    holidayId: id,
    before: z.strictObject(holidayFields),
  }),
  'user.holiday_added': created(holidayFields, { holidayId: id }),
  'user.holiday_updated': updated(holidayFields, { holidayId: id }),
  'user.holiday_removed': z.strictObject({ holidayId: id, before: z.strictObject(holidayFields) }),
  /**
   * Configurações › E-mail saved. `before`/`after`: only the fields that changed (all of them in
   * `after` on the first save). `password`: whether the SMTP password changed, never its value.
   * Emitted only when something changed.
   */
  'company.email_settings_saved': z.strictObject({
    isFirstSave: z.boolean(),
    before: emailSettingsFields,
    after: emailSettingsFields,
    password: z.enum(['unchanged', 'changed', 'removed']),
  }),

  // Configurações › Backup (schemas/backups.ts). The settings and destination events belong to
  // the company (`entityId`: the company's id; the destination's id is in the payload); the
  // others to the backup run (`entityId`: the run's id). The worker writes the run's progress as
  // the system. No payload carries a secret, and none a raw transport error: an error is a code
  // and a short message.

  /**
   * Agenda, Manter, Incluir or the key saved. `before`/`after`: only the fields that changed (all
   * of them in `after` on the first save). `publicKey`: whether the key changed: `added` when
   * there was none before, so the log says the key was set rather than replaced. Emitted only when
   * something changed.
   */
  'backup.settings_saved': z.strictObject({
    isFirstSave: z.boolean(),
    before: backupSettingsFields,
    after: backupSettingsFields,
    publicKey: z.enum(['unchanged', 'added', 'changed', 'removed']),
  }),
  /**
   * A destination saved. `name`: its name now, so the log can say which. `before`/`after`: only
   * the fields that changed (all of them in `after` when it is new). `secret`: whether it changed.
   */
  'backup.destination_saved': z.strictObject({
    destinationId: id,
    kind: z.enum(backupDestinationKinds),
    name: text(BACKUP_DESTINATION_NAME_MAX),
    isNew: z.boolean(),
    before: z.strictObject(backupDestinationFields).partial(),
    after: z.strictObject(backupDestinationFields).partial(),
    secret: secretChange,
  }),
  'backup.destination_removed': z.strictObject({
    destinationId: id,
    kind: z.enum(backupDestinationKinds),
    before: z.strictObject(backupDestinationFields),
  }),
  /** "Fazer backup agora" queued a backup. */
  'backup.requested': z.strictObject({
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
  }),
  /**
   * The worker started the backup. `publicKey`: the key it is encrypted with (a public key, no
   * secret), so the history says which key opens it. `scheduledSlotAt`: the schedule's time it
   * runs for; null for one asked for by hand.
   */
  'backup.started': z.strictObject({
    trigger: z.enum(backupRunTriggers),
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
    publicKey: text(BACKUP_PUBLIC_KEY_MAX),
    scheduledSlotAt: isoDateTime.nullable(),
  }),
  'backup.succeeded': z.strictObject({
    fileName: backupFileName,
    sizeBytes: z.number().int().min(0),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  'backup.failed': z.strictObject({
    errorCode: backupErrorCode,
    errorMessage: backupErrorMessage,
  }),
  /** `attemptCount`: the attempts it took, this one included. */
  'backup.copy_succeeded': z.strictObject({
    destinationId: id,
    attemptCount: z.number().int().min(1),
  }),
  /**
   * An attempt failed. `nextAttemptAt`: when it is tried again; null when it was the last. Also a
   * copy still waiting when its backup was deleted (`backup_deleted`), whose `attemptCount` may
   * then be 0.
   */
  'backup.copy_failed': z.strictObject({
    destinationId: id,
    attemptCount: z.number().int().min(0),
    errorCode: backupErrorCode,
    errorMessage: backupErrorMessage,
    nextAttemptAt: isoDateTime.nullable(),
  }),
  /** The file was removed from the server: Excluir, or keeping only the newest backups. */
  'backup.deleted': z.strictObject({
    fileName: backupFileName,
    reason: z.enum(backupDeleteReasons),
  }),
  /** Someone downloaded the backup: it is the whole company's data, so who did is kept. */
  'backup.downloaded': z.strictObject({ fileName: backupFileName }),
  /**
   * "Ativar backups neste servidor" (ruling R21): the database came from another server, and an
   * administrator turned backups on here. `installationId`: this server's backups folder's id,
   * `previousInstallationId` the other server's. The backups whose file is not here were taken off
   * the list (`backup.deleted`, `not_on_this_server`, for each one with a file) and the ones the
   * other server was making were ended (`backup.failed`, `interrupted`).
   */
  'backup.installation_adopted': z.strictObject({
    installationId: id,
    previousInstallationId: id.nullable(),
    runsNotOnThisServer: z.number().int().min(0),
    runsInterrupted: z.number().int().min(0),
  }),
  /**
   * Restaurar backup (restore design, 2026-12-16) put a backup in place of the company's data:
   * written into the restored history, which has nothing of what came after `backupCreatedAt`.
   * The actor is the administrator who did it, or the system when the backup is of another server
   * and has no such person; `restoredByName` says who either way. `safetyBackupFileName`: the
   * backup made of what was here before; null when there was nothing, or nothing was erased.
   */
  'backup.restored': z.strictObject({
    fileName: backupFileName,
    backupCreatedAt: isoDateTime,
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
    restoredByName: name,
    safetyBackupFileName: backupFileName.nullable(),
  }),

  /** Never the password hash. `profileId` came with permission profiles: older rows have none. */
  'user.created': created({
    username: z.string().min(1).max(64),
    email: z.string().min(1).max(255).nullable(),
    name,
    role: z.enum(actorRoles),
    profileId: id.optional(),
    isActive: z.boolean(),
    isBot: z.boolean().optional(),
    locale: z.string().min(1).max(16),
  }),
  /**
   * The person was bound to another permission profile (spec §23). Entity: the user. `role` is
   * there when it changed with it: a built-in profile carries its role, which visibility reads.
   */
  'user.profile_assigned': z.strictObject({
    before: z.strictObject({ profileId: id, role: z.enum(actorRoles).optional() }),
    after: z.strictObject({ profileId: id, role: z.enum(actorRoles).optional() }),
  }),

  /** A permission profile (spec §23). `copyOfProfileId`: made with "Copiar" from that one. */
  'permission_profile.created': created(profileFields, { copyOfProfileId: id.optional() }),
  /**
   * Renamed, described again, or switches changed (`grants`: the whole set, both sides; `reaches`:
   * the whole set, both sides, when a reach changed). `reason: 'reach_conversion'` when the
   * system converted the profile to reaches at start (apps/api/src/maintenance).
   */
  'permission_profile.updated': updated(profileEditableFields, {
    reason: z.enum(['reach_conversion']).optional(),
  }),
  /** Deleted while nobody was bound to it. `before` is the profile as it was. */
  'permission_profile.deleted': z.strictObject({ before: z.strictObject(profileEditableFields) }),

  /**
   * Someone (an admin, or the system for `pnpm dev:test-logins`) set the person's password.
   * Nothing in the payload: never the password or its hash.
   */
  'user.password_set': z.strictObject({}),
  /**
   * Configurações › Usuários › Redefinir senha: an administrator gave the person a temporary
   * password, which they must change at their next login. Never the password or its hash.
   */
  'user.password_reset': z.strictObject({}),
  /**
   * Configurações › Usuários (name, username, email, deactivated or reactivated, the profile
   * fields), Meu perfil (the person's own name, email, language and profile fields), and cleaning
   * stored text (apps/api/src/maintenance/clean-stored-text.ts). Older rows hold only `name`.
   */
  'user.updated': updated({
    name,
    username: importedUserFields.username,
    email: importedUserFields.email,
    isActive: z.boolean(),
    locale: z.enum(APP_LOCALES),
    timeZone: z.string().max(64).nullable(),
    // Only in events from before migration 0038, which took Cargo, Telefone, Data de nascimento
    // and Na empresa desde out of Meu perfil. Events are permanent history, so the rows that
    // hold them must still parse; nothing writes these keys any more.
    jobTitle: text(PROFILE_JOB_TITLE_MAX_BEFORE_0038).nullable(),
    phoneNumber: text(PROFILE_PHONE_NUMBER_MAX_BEFORE_0038).nullable(),
    birthDate: day.nullable(),
    /** `YYYY-MM`. */
    worksHereSince: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .nullable(),
  }),
  /** Meu perfil › Foto: a new photo, or the photo taken off (`fileKey: null`). Entity: the user. */
  'user.photo_changed': z.strictObject({
    before: z.strictObject({ fileKey: id.nullable() }),
    after: z.strictObject({ fileKey: id.nullable() }),
  }),
  /**
   * install.sh made this person its `admin` / `admin`: only people management, until deleted
   * (apps/api/src/initial-admin.ts). Entity: the user. Written once, by the system.
   */
  'user.setup_account_marked': z.strictObject({}),
  /**
   * The installer's `admin` deleted for good (commands/setup-account.ts): the one person ever
   * deleted, so `before` keeps who it was for the history that still names its id.
   */
  'user.deleted': z.strictObject({
    before: z.strictObject({ username: importedUserFields.username, name }),
  }),
  /**
   * A duplicate person merged into the one who stays (pnpm db:merge-people): everything that
   * pointed at the duplicate now points at `keptId`, and the duplicate is deleted. Entity: the
   * duplicate, whose name `before` keeps for the history. `moved`: rows moved, by `table.column`;
   * `alreadyThere`: rows dropped because the person who stays already had the same one. Not a row
   * of the Log de atividades: listing it there would change the log's partial index on `events`
   * (a migration that rebuilds it), for a rare maintenance step.
   */
  'user.merged': z.strictObject({
    before: z.strictObject({ username: importedUserFields.username, name }),
    keptId: id,
    moved: z.record(z.string(), z.number().int().nonnegative()),
    alreadyThere: z.record(z.string(), z.number().int().nonnegative()),
  }),
  /** Meu perfil › Redefinir senha: the person changed their own password. Never the password or its hash. */
  'user.password_changed': z.strictObject({}),
  /** One private API pair was issued. Never include either credential, hash or ciphertext. */
  'user.api_credentials_created': z.strictObject({}),
  'user.api_credentials_regenerated': z.strictObject({}),

  /**
   * The person's own settings (theme, board tab, task tabs, open done columns, only my tasks,
   * notificações do sistema, the card fields hidden per board, the columns of Todos os projetos
   * and Todos os clientes, null for the list's own, whether a click on a task goes to its tab, and
   * how often the description saves by itself, null for only on Concluir, and what play does to
   * the person's own order on Eu, Fica em primeiro or Volta ao lugar, and what a middle-button
   * click on a task tab does, Fecha a aba or Abre numa nova aba do navegador, whether a click
   * outside a modal closes it, and whether screens open as tabs, with the screen tabs' paths).
   * Entity: the user.
   */
  'user.preferences_updated': updated({
    theme: z.enum(THEME_NAMES),
    boardId: id.nullable(),
    taskTabs: z.array(z.number().int().positive()).max(MAX_TASK_TABS),
    openDoneStages: z.array(id).max(MAX_OPEN_DONE_STAGES),
    onlyMyTasks: z.boolean(),
    systemNotifications: z.boolean(),
    hiddenCardFieldsByBoard: z
      .record(id, z.array(z.enum(CARD_FIELDS)))
      .refine((byBoard) => Object.keys(byBoard).length <= MAX_CARD_FIELD_BOARDS),
    projectListColumns: z.array(z.enum(projectSortKeys)).nullable(),
    clientListColumns: z.array(z.enum(clientSortKeys)).nullable(),
    // The former choices stay readable: events are permanent history.
    openTasksIn: z.enum([...TASK_OPENING_CHOICES, ...FORMER_TASK_OPENING_PLACES]),
    descriptionAutosaveMinutes: z.literal(DESCRIPTION_AUTOSAVE_MINUTES).nullable(),
    priorityOnPlay: z.enum(PRIORITY_ON_PLAY_CHOICES),
    tabMiddleClick: z.enum(TAB_MIDDLE_CLICK_CHOICES),
    closeModalsOnOutsideClick: z.boolean(),
    openScreensInTabs: z.boolean(),
    screenTabs: z.array(screenTabPathSchema).max(MAX_SCREEN_TABS),
  }),
  /** A board starred in the board switcher (★), listed first there. Entity: the user. */
  'user.board_favourited': created({ boardId: id }),
  'user.automation_set': z.strictObject({
    automationId: id,
    before: personalAutomationBody.nullable(),
    after: personalAutomationBody.nullable(),
  }),
  /**
   * A personal automation ran for one task, caused by `triggerEventId` (plan 2026-12-03 batch 1).
   * Entity: the automation. `outcome`: `applied` (something changed), `unchanged` (nothing to
   * change) or `skipped` (every action was refused). `skippedActions`: each action that could not
   * act, with why. The changes themselves are their own events, marked with the automation.
   */
  'personal_automation.ran': z.strictObject({
    taskId: id,
    triggerEventId: id,
    outcome: z.enum(personalAutomationRunOutcomes),
    skippedActions: z.array(
      z.strictObject({
        position: z.number().int().min(0),
        kind: z.enum(personalAutomationActionKinds),
        reason: z.enum(personalAutomationSkipReasons),
      }),
    ),
  }),
  /** The star taken off. Entity: the user; `before` is the favourite that ended. */
  'user.board_unfavourited': z.strictObject({ before: z.strictObject({ boardId: id }) }),
  /**
   * The person's own order of their tasks (Eu › Tarefas para mim › Por prioridade) replaced
   * whole: task ids, most important first. Entity: the user.
   */
  'user.task_priorities_set': z.strictObject({
    before: z.strictObject({ taskIds: z.array(id).max(MAX_TASK_PRIORITIES) }),
    after: z.strictObject({ taskIds: z.array(id).max(MAX_TASK_PRIORITIES) }),
  }),

  /**
   * Configurações › Usuários: the person's whole week was set (Carga horária, Turno, Intervalo
   * de almoço). Both sides hold the seven days; `before` is the default week when it was never
   * set (`wasDefault`). Entity: the user.
   */
  'user.work_schedule_set': z.strictObject({
    wasDefault: z.boolean(),
    before: z.strictObject({ days: z.array(workDayEvent).length(7) }),
    after: z.strictObject({ days: z.array(workDayEvent).length(7) }),
  }),
  /** A period of Férias / folgas. Entity: the user; the period's id is in the payload. */
  'user.time_off_added': created(timeOffFields, { timeOffId: id }),
  /** Only the fields that changed. */
  'user.time_off_updated': updated(timeOffFields, { timeOffId: id }),
  /** Removed (a mistake, plans changed). `before` is the period as it was. */
  'user.time_off_removed': z.strictObject({
    timeOffId: id,
    before: z.strictObject(timeOffFields),
  }),

  // `isArchived` came with the Configurações panel: older `team.created` rows have none (false).
  'team.created': created({ name, isArchived: z.boolean().optional() }),
  /** Renamed, archived or restored. */
  'team.updated': updated({ name, isArchived: z.boolean(), isLocked: z.boolean() }),
  'team.task_types_set': z.strictObject({
    before: z.object({ taskTypeIds: z.array(id) }),
    after: z.object({ taskTypeIds: z.array(id) }),
  }),
  /**
   * The team row is gone (Configurações › Equipes › Apagar; only a team with no task on any of its
   * boards). `before` is the row; `snapshot` names its people and the boards it was taken off
   * (each also has its own `board.team_removed`; `board.updated` before migration 0028), since
   * those links go with it.
   */
  'team.deleted': z.strictObject({
    before: z.strictObject({ name, isArchived: z.boolean(), isLocked: z.boolean() }),
    snapshot: z.strictObject({
      members: z.array(personAtTheTime.extend({ isManager: z.boolean() })),
      boards: z.array(z.strictObject({ boardId: id, name })),
    }),
  }),
  /** Entity: the team. */
  'team.member_added': created({ userId: id, isManager: z.boolean() }),
  /** Somebody taken off the team. Entity: the team; `before` is the membership that ended. */
  'team.member_removed': z.strictObject({
    before: z.strictObject({ userId: id, isManager: z.boolean() }),
  }),

  'client.created': created(clientFields),
  'client.updated': updated(clientFields),

  'project.created': created(projectFields),
  'project.updated': updated(projectFields),

  // Sprint staffing changes independently of board access.
  'board.sprint_participants_set': z.strictObject({
    before: z.strictObject({ userIds: z.array(id) }),
    after: z.strictObject({ userIds: z.array(id) }),
  }),
  /**
   * "Conta na capacidade do sprint" turned off or on for one participant (owner, 2026-12-04): off,
   * the person stays in the sprint but their hours and work are apart from its capacity.
   */
  'board.sprint_participant_capacity_set': z.strictObject({
    userId: id,
    before: z.strictObject({ isCountedInCapacity: z.boolean() }),
    after: z.strictObject({ isCountedInCapacity: z.boolean() }),
  }),
  /**
   * `isLocked` came with Quadros' ⋯ menu: older rows have none (false). Until migration 0028 a
   * board had one team, in `teamId`; since then each team it starts open to has its own
   * `board.team_added`, as each first member has its `board.member_added`.
   */
  'board.created': created({
    name,
    isSprint: z.boolean().optional(),
    sprintStartsOn: z.string().nullable().optional(),
    sprintEndsOn: z.string().nullable().optional(),
    teamId: id.nullable().optional(),
    isLocked: z.boolean().optional(),
  }),
  /**
   * Locked or unlocked (Quadros › ⋯ › Bloquear), renamed or its sprint dates set (Configurações ›
   * Geral; dates since migration 0036), or its name cleaned
   * (apps/api/src/maintenance/clean-stored-text.ts). `teamId` is only in rows written before
   * migration 0028, when a board had one team; its teams now change with `board.team_added` and
   * `board.team_removed`.
   */
  'board.updated': updated({
    isSprint: z.boolean(),
    name,
    isLocked: z.boolean(),
    teamId: id.nullable(),
    sprintStartsOn: z.iso.date().nullable(),
    sprintEndsOn: z.iso.date().nullable(),
  }),
  /**
   * The board row is gone (Quadros › ⋯ › Apagar; only a board without tasks). `before` is the
   * row; `snapshot` names its teams, columns and people, since those rows go with it. Rows written
   * before migration 0028 have `before.teamId` and `snapshot.teamName` (one team) instead of
   * `snapshot.teamNames`.
   */
  'board.deleted': z.strictObject({
    before: z.strictObject({ name, teamId: id.nullable().optional(), isLocked: z.boolean() }),
    snapshot: z.strictObject({
      teamName: name.nullable().optional(),
      teamNames: z.array(name).optional(),
      stages: z.array(name),
      members: z.array(personAtTheTime.extend({ isAdmin: z.boolean() })),
    }),
  }),
  /**
   * The board opened to one more team (Acesso › Equipes, a tick): its people now see it. One
   * event per team, like `board.member_added` per person, so two admins ticking different teams
   * at once never undo each other. Entity: the board.
   */
  'board.team_added': created({ teamId: id }),
  /** The board closed to a team (an untick, or the team deleted). `before` names the team. */
  'board.team_removed': z.strictObject({ before: z.strictObject({ teamId: id }) }),
  /** Entity: the board. */
  'board.member_added': created({ userId: id, isAdmin: z.boolean() }),
  /** Somebody taken off the board (Acesso). Entity: the board; `before` is the membership. */
  'board.member_removed': z.strictObject({
    before: z.strictObject({ userId: id, isAdmin: z.boolean() }),
  }),
  /** Entity: the board; `stageId` says which stage. */
  'board.stage_created': created(stageFields, { stageId: id }),
  'board.stage_updated': updated(stageEditableFields, { stageId: id }),
  /** The stage row is gone; `before` is what it was. Only an empty, not fixed stage can go. */
  'board.stage_removed': z.strictObject({ stageId: id, before: z.strictObject(stageFields) }),
  /**
   * The board's chain rules were replaced (spec §22, A8): every rule before and after, by
   * trigger type. Emitted only when something changed.
   */
  'board.chain_rules_set': z.strictObject({
    before: z.array(chainRule),
    after: z.array(chainRule),
  }),
  /**
   * The board's Organizar coluna order was saved (2026-12-09): every column of the board shares it,
   * and the automatic ones put entering tasks in it. Emitted only when it changed; `before` is
   * empty the first time. Entity: the board.
   */
  'board.organize_order_set': z.strictObject({ before: organizeOrder, after: organizeOrder }),

  /**
   * A column rule added to the board (Automações › Regras de colunas, or copied from another
   * board). Entity: the board; `ruleId` says which rule.
   */
  'board.column_rule_created': created(columnRuleFields, { ruleId: id }),
  /** A column rule changed: only what changed. */
  'board.column_rule_updated': updated(columnRuleFields, { ruleId: id }),
  /** A column rule removed (deleted, replaced by a copy, or gone with its column). */
  'board.column_rule_deleted': z.strictObject({
    ruleId: id,
    before: z.strictObject(columnRuleFields),
  }),

  /**
   * A board rule "Criar em outro quadro" added (Automações, cross-board-chain.md). Entity: the
   * board it belongs to; `automationId` says which rule. `savedBy` is whose permissions it runs with.
   */
  'board.automation_created': created(boardAutomationFields, { automationId: id }),
  /** A board rule changed (saving it again also makes the saver the one it acts as). */
  'board.automation_updated': updated(boardAutomationFields, { automationId: id }),
  /** A board rule removed. */
  'board.automation_deleted': z.strictObject({
    automationId: id,
    before: z.strictObject(boardAutomationFields),
  }),
  /**
   * A board rule ran for the task that entered its column, caused by `triggerEventId`. Entity:
   * the rule. `createdTaskId`: the task it created; `skipReason`: why it created nothing, or
   * `missing_estimate` when it created something without some hours (`missingTypeIds`). The
   * task it created is its own `task.created`, marked with the rule.
   */
  'board_automation.ran': z.strictObject({
    taskId: id,
    triggerEventId: id,
    outcome: z.enum(boardAutomationRunOutcomes),
    skipReason: z.enum(boardAutomationSkipReasons).nullable(),
    createdTaskId: id.nullable(),
    targetBoardId: id.nullable(),
    missingTypeIds: z.array(id),
    /**
     * Who said Criar, when a person's own move fired the rule and it asked them first (owner,
     * 2026-12-10); absent for a run nobody was asked about.
     */
    confirmedBy: id.optional(),
  }),

  /** A type made by hand in the Configurações panel. Entity: the type. */
  'task_type.created': created(taskTypeFields),
  /**
   * A type changed by hand. At first only its short name (the tag of its follow-ups' titles);
   * name, colour and hidden were added with the Configurações panel. Entity: the type.
   */
  'task_type.updated': updated({
    shortName: text(TASK_TYPE_SHORT_NAME_MAX).nullable(),
    name,
    color: taskTypeFields.color,
    isHidden: z.boolean(),
    standardEffortMinutes: taskTypeFields.standardEffortMinutes,
    workKind: z.enum(taskTypeWorkKinds).nullable(),
  }),

  'tag.created': created(tagFields),
  /** Renamed, recoloured, archived or restored. */
  'tag.updated': updated(tagFields),

  /** A reason added to Configurações › Motivos de justificativa. Entity: the reason. */
  'justification_reason.created': created(justificationReasonFields),
  /**
   * Renamed, archived, restored (at the end of the list) or moved; a reorder emits one per move.
   */
  'justification_reason.updated': updated(justificationReasonFields),

  /**
   * The importer created or changed a type from Runrun.it (spec §10, I1). Entity: the type.
   * Created: `before` is null and `after` holds every field. Changed: `before` and `after` hold
   * only the changed fields, as in `*.updated`. A type that did not change emits nothing.
   */
  'task_type.imported': z.union([
    created(taskTypeFields, { ...importedFrom, before: z.null() }),
    updated(importedTaskTypeFields, importedFrom),
  ]),

  // The rest of the Runrun.it import (spec §10). Entity: the imported row; a stage belongs to its
  // board, and its id is in the payload. Members added to teams and boards emit the usual
  // `team.member_added` / `board.member_added`.

  /**
   * Role, locale and active flag are set once, on creation; a re-import keeps changes made here.
   * `isFormer`: created as a former person, someone a task or comment names who is no longer in
   * Runrun.it's GET /users (inactive, no email). If they show up there again, the change that
   * makes them active again, with their role from Runrun.it, is the one exception.
   */
  'user.imported': z.union([
    created(importedUserFields, {
      ...importedFrom,
      before: z.null(),
      isFormer: z.literal(true).optional(),
    }),
    updated({ email: importedUserFields.email, name }, importedFrom),
    z.strictObject({
      ...importedFrom,
      before: rehiredSide(false),
      after: rehiredSide(true),
    }),
  ]),
  'team.imported': imported({ name }, { name }),
  'client.imported': imported(clientFields, clientFields),
  /** `createdAt` (when Runrun.it created it) came with migration 0034; older rows have none. */
  'project.imported': imported(
    { ...projectFields, createdAt: isoDateTime.optional() },
    { ...projectFields, createdAt: isoDateTime.optional() },
  ),
  // `teamId` (always null: Runrun.it boards come without a team) only in rows before 0028.
  'board.imported': imported({ name, teamId: id.nullable().optional() }, { name }),
  'board.stage_imported': imported(stageFields, stageEditableFields, { stageId: id }),
  /** `createdAt` is when the task was created in Runrun.it. Assignees in order. */
  'task.imported': imported(
    {
      ...importedTaskFields,
      ...laterTaskFields,
      number: z.number().int().positive(),
      createdAt: isoDateTime,
    },
    importedTaskFields,
  ),
  /** `createdAt` is when it was written in Runrun.it. */
  'comment.imported': imported(
    {
      taskId: id,
      authorId: id,
      body: text(COMMENT_BODY_MAX),
      createdAt: isoDateTime,
      editedAt: isoDateTime.nullable(),
    },
    { body: text(COMMENT_BODY_MAX), editedAt: isoDateTime.nullable() },
    { taskId: id },
  ),

  'task.created': created(
    {
      number: z.number().int().positive(),
      boardId: id,
      stageId: id,
      position,
      isClosed: z.boolean(),
      createdBy: id.nullable(),
      ...taskEditableFields,
      // Added in delivery 1: older `task.created` rows have neither.
      description: taskEditableFields.description.optional(),
      createdFromTaskId: id.nullable().optional(),
      // Added with chained follow-ups (A2): a main task's chain, and a follow-up's main task.
      followups: z.array(chainItem).optional(),
      mainTaskId: id.nullable().optional(),
      ...laterTaskFields,
    },
    {
      /**
       * Whether the board's chain rule gave the chain (spec §22): true when the type has
       * a rule and `applyChainRule` did not refuse it. Only `tasks.create` and
       * `tasks.clone` say it; older rows, follow-ups and imported tasks have none.
       */
      appliedChainRule: z.boolean().optional(),
    },
  ),
  'task.updated': updated(taskEditableFields),
  /**
   * Planejamento: the hours planning agreed for a type of task still to be created from this one
   * (cross-board-chain.md §1), set, changed or cleared (null). Entity: the task.
   */
  'task.planned_estimate_set': z.strictObject({
    taskTypeId: id,
    before: z.number().int().positive().max(PLANNED_ESTIMATE_MINUTES_MAX).nullable(),
    after: z.number().int().positive().max(PLANNED_ESTIMATE_MINUTES_MAX).nullable(),
    /**
     * Whether the step was and is Contínua (no hours; owner, 2026-12-10). Absent on events from
     * before Contínua steps existed, which were never Contínua.
     */
    wasOngoing: z.boolean().optional(),
    isOngoing: z.boolean().optional(),
  }),
  /**
   * The steps one board rule creates from this task after its own task, changed on this task
   * (owner, 2026-12-10): type ids before and after, in order. Entity: the task.
   */
  'task.planned_steps_set': z.strictObject({
    automationId: id,
    before: z.array(id),
    after: z.array(id),
  }),
  /**
   * Planejamento: the person planning picked to do a type of task still to be created from this
   * one (owner, 2026-12-03), set, changed or cleared (null); user ids. Entity: the task.
   */
  'task.planned_assignee_set': z.strictObject({
    taskTypeId: id,
    before: id.nullable(),
    after: id.nullable(),
  }),
  /**
   * The person planned for this task's step could no longer be assigned on its board when it was
   * created (they left the board or the company): it was created without them. Entity: the created
   * task.
   */
  'task.planned_assignee_skipped': z.strictObject({ taskTypeId: id, userId: id }),
  /**
   * Planejamento: the board a board rule creates on for this task, chosen instead of the rule's
   * own target, changed, or given back to the rule (null). Entity: the task.
   */
  'task.planned_target_set': z.strictObject({
    automationId: id,
    before: id.nullable(),
    after: id.nullable(),
  }),
  /**
   * Planejamento: the project of the task a board rule creates from this one, chosen instead of
   * this task's own project, changed, or given back to it (null). Entity: the task.
   */
  'task.planned_project_set': z.strictObject({
    automationId: id,
    before: id.nullable(),
    after: id.nullable(),
  }),
  /**
   * Tarefas encadeadas: the title of the task a board rule creates from this one, planned instead
   * of this task's own title, changed, or given back to it (null). Entity: the task.
   */
  'task.planned_title_set': z.strictObject({
    automationId: id,
    before: text(500).nullable(),
    after: text(500).nullable(),
  }),
  /** The task's tags were replaced (spec §20): every tag id before and after, sorted. */
  'task.tags_set': z.strictObject({
    before: z.array(id),
    after: z.array(id),
    automationId: id.optional(),
    automationName: name.optional(),
  }),
  /**
   * A change of stage and/or of place within the stage. Both sides of both, always. A move to a
   * stage of another board (bulk "Alterar etapa e quadro", A7) also names both boards; a move
   * within the board has neither.
   */
  'task.moved': z
    .strictObject({
      fromStageId: id,
      toStageId: id,
      fromPosition: position,
      toPosition: position,
      fromBoardId: id.optional(),
      toBoardId: id.optional(),
    })
    .refine((moved) => (moved.fromBoardId === undefined) === (moved.toBoardId === undefined), {
      error: '`fromBoardId` and `toBoardId` go together',
    }),
  /**
   * A finished task (in a `done` stage, delivered or aborted) moved to a stage that is not `done`:
   * reopened, so it can be changed again. Written right after its `task.moved`, in the same
   * command. `finishedAt`: when it had entered the `done` stage it left, so reports can tell how
   * long after its delivery it came back. `reason` (one of `reopenReasons`) and `note` are what the
   * person gave in the Reabrir dialog, null when skipped. Who and when are the event's own.
   */
  'task.reopened': z.strictObject({
    fromStageId: id,
    toStageId: id,
    finishedAt: isoDateTime,
    reason: z.enum(reopenReasons).nullable(),
    note: text(REOPEN_NOTE_MAX).nullable(),
  }),
  /**
   * The task entered a column without meeting its rules (Regras de colunas): someone with "Mover
   * tarefas sem cumprir os requisitos" confirmed the move anyway. Written right after its
   * `task.moved`, in the same command. `stageId`: the column; `rules`: each rule not met, with
   * what it required. Who and when are the event's own.
   */
  'task.column_rules_bypassed': z.strictObject({
    stageId: id,
    rules: z.array(z.strictObject({ ruleId: id, requirement: columnRuleRequirement })).min(1),
  }),
  /**
   * The board's chain rule changed the steps still to be created of the round being worked: the
   * rule was saved (`isRuleUpdate`), or the task's type or board changed (spec §22; owner,
   * 2026-12-11). The round's steps before and after. Also when someone
   * changed the steps still to be created on the task (with `round`), and when a board rule's
   * task got the steps planned on its source task.
   */
  'task.chain_set': z.strictObject({
    before: z.array(chainItem),
    after: z.array(chainItem),
    /**
     * The round changed, when steps were removed, added, moved or made Contínua on the task
     * (owner, 2026-12-10); absent when the board's rule or a board automation set them.
     */
    round: z.number().int().min(1).optional(),
    /** The board's rule was saved, by the event's actor, and reached this task (2026-12-11). */
    isRuleUpdate: z.literal(true).optional(),
  }),
  /**
   * A main task delivered again after a reopen, once its latest round's first follow-up existed,
   * got a new round of its chain (spec §22): the same steps, every item still to be created.
   */
  'task.chain_round_started': z.strictObject({
    round: z.number().int().min(2),
    items: z.array(chainItem),
  }),
  /**
   * Entity: a task that existed already, made the task of its main task's chain item `followupId`:
   * the repair of imported tasks (link-imported-chains.ts), whose import brought no chains. The
   * chain did not create it, which is what `followup.created` says.
   */
  'task.chain_linked': z.strictObject({
    followupId: id,
    mainTaskId: id,
    round: z.number().int().min(1),
    position: z.number().int().min(0),
    typeId: id,
  }),
  /**
   * Someone turned the main task's Tarefas encadeadas off or on (owner, 2026-12-10). Off, its
   * delivery neither offers nor creates the chain's tasks; the steps stay as they were.
   */
  'task.chain_enabled_set': z.strictObject({ isEnabled: z.boolean() }),
  /** One person added to the task's assignees (create and edit emit one per person). */
  'task.assigned': z.strictObject({ userId: id }),
  /** One person taken off the task's assignees. */
  'task.unassigned': z.strictObject({ userId: id }),
  /**
   * One person starts following the task (Seguidores): any active person of the company. They see
   * the task from then on, even without its board (packages/db/src/visibility.ts).
   */
  'task.follower_added': created(
    { userId: id },
    // Set when a share made them a follower (tasks.share): the share's own bell entry tells them,
    // so the worker does not add a "seguidor" one.
    { viaShare: z.literal(true).optional() },
  ),
  /**
   * Compartilhar: the task was sent to these people, each with their own share row, and put into
   * their tabs. `note` is the sender's, null for none. Entity: the task.
   */
  'task.shared': created({
    shares: z.array(z.strictObject({ shareId: id, userId: id })).min(1),
    note: text(TASK_SHARE_NOTE_MAX).nullable(),
  }),
  /** The receiver opened (or closed) the tab of these shares of the task: it stops glowing. */
  'task.share_opened': created({ userId: id, shareIds: z.array(id).min(1) }),
  /** One person stops following the task. */
  'task.follower_removed': z.strictObject({ before: z.strictObject({ userId: id }) }),
  /**
   * The task's owner (its creator, a board admin or a company admin) lets one follower edit the
   * task as if they were on its board ("pode editar"); they still cannot open the board.
   */
  'task.follower_edit_granted': created({ userId: id }),
  /** The task's owner takes "pode editar" back from one follower. */
  'task.follower_edit_revoked': z.strictObject({ before: z.strictObject({ userId: id }) }),
  /**
   * Entity: a clone ("Clonar", spec §26), right after its `task.created`; `fromNumber` is the task
   * it was cloned from. The clone's log reads "clonada de #N".
   */
  'task.cloned': z.strictObject({ fromNumber: z.number().int().positive() }),
  /**
   * The task was deleted (spec §28): its row and everything that belonged only to it are gone,
   * so `snapshot` keeps what a person needs to read about it later, by name. `fileKeys` are the
   * files of its deleted attachments, for the worker to remove from disk (a key still used by
   * another row stays). Before migration 0017 deletes were soft and the event had `number` only.
   * `boardId`: the board it was on, so the live `company` topic can tell who saw it (added with
   * that topic; older events have none).
   */
  'task.deleted': z.strictObject({
    number: z.number().int().positive(),
    boardId: id.optional(),
    snapshot: taskSnapshot.optional(),
    fileKeys: z.array(id).optional(),
  }),
  /**
   * Entity: a task that pointed at a task just deleted (spec §28); the link is cut and the
   * deleted task's number kept here. `created_from`: this task was created from it (the number
   * also stays in `created_from_task_number`). `main_task`: this follow-up's main task was
   * deleted, so it is a task of its own now. `followup`: the follow-up created for this main
   * task's chain item `followupId` was deleted, so that step is pending again.
   */
  'task.link_cut': z.strictObject({
    link: z.enum(['created_from', 'main_task', 'followup']),
    deletedTaskNumber: z.number().int().positive(),
    followupId: id.optional(),
  }),
  /**
   * Entity: the follow-up task just created from a chain item, right after its `task.created`.
   * `followupId` is the chain item, `mainTaskId` the chain's main task.
   */
  /**
   * The person a chain step's task will be assigned to when it is created (owner, 2026-12-03), set,
   * changed or cleared (null); user ids. Entity: the main task, whose chain it is.
   */
  'followup.planned_assignee_set': z.strictObject({
    followupId: id,
    typeId: id,
    before: id.nullable(),
    after: id.nullable(),
  }),
  'followup.created': z.strictObject({
    followupId: id,
    mainTaskId: id,
    position: z.number().int().min(0),
    /** The item's round (spec §22); added with chain rounds, so older events have none. */
    round: z.number().int().min(1).optional(),
    typeId: id,
  }),

  // Comments (spec §21). Entity: the comment; `taskId` says whose. A comment copied to the main
  // task of a chain (§22) is two comments: the original's `comment.created` names the copy in
  // `copiedTo`, and the copy's own `comment.created` (right after) names the original in `copyOf`.

  'comment.created': created(
    {
      taskId: id,
      authorId: id,
      body: text(COMMENT_BODY_MAX, 0),
      mentions: z.array(id).max(MAX_COMMENT_MENTIONS),
      copyOfCommentId: id.nullable(),
      /** The files it carries (delivery 1 A4); on a copy, the copies' ids. Absent on old rows. */
      attachmentIds: z.array(id).max(MAX_COMMENT_ATTACHMENTS).optional(),
      imageAnchor: imageCommentAnchor.optional(),
    },
    { copiedTo: commentRef.optional(), copyOf: commentRef.optional() },
  ).refine(
    (payload) => payload.after.body.trim() !== '' || (payload.after.attachmentIds?.length ?? 0) > 0,
    'An empty comment needs an attachment',
  ),
  /** An edit by the author: only the fields that changed. */
  'comment.edited': updated(
    {
      body: text(COMMENT_BODY_MAX, 0),
      mentions: z.array(id).max(MAX_COMMENT_MENTIONS),
    },
    { taskId: id },
  ),
  /**
   * The comment and its files are gone (spec §28; before migration 0017 a soft delete). Each of
   * its files has its own `attachment.deleted` just before this one.
   */
  'comment.deleted': z.strictObject({ taskId: id }),

  // Attachments (spec §21). Entity: the attachment. A file uploaded on its own (to the task, or
  // onto a comment), and each file a clone copies (§26), emits `attachment.created`. Linking files to a new comment, and their copies
  // on the main task, are in that comment's `comment.created` (`attachmentIds`) instead.
  // `fileKey` names the bytes on disk; copies share it.

  'attachment.created': created({
    taskId: id,
    commentId: id.nullable(),
    fileKey: id,
    fileName: text(ATTACHMENT_NAME_MAX),
    contentType: z.string().min(1).max(255),
    sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
    uploadedBy: id,
  }),
  /**
   * The row is gone (spec §28; before migration 0017 a soft delete). `fileKey`: its file, which
   * the worker removes from disk once no other row (a copy) uses it.
   */
  'attachment.deleted': z.strictObject({ taskId: id, fileKey: id.optional() }),
  /** So far only from cleaning stored text (apps/api/src/maintenance/clean-stored-text.ts). */
  'attachment.updated': updated({ fileName: text(ATTACHMENT_NAME_MAX) }, { taskId: id }),

  // Time records (spec §15, §24). Entity: the time entry. Every payload names `taskId` and
  // `userId`, so `events.task_id` files them under the task's Registro. Runrun.it's webhooks call
  // started and stopped `assignment.played` and `assignment.paused`.

  /** A timer started: the person pressed play. `stageId`: where the task was. */
  'time_entry.started': created({
    taskId: id,
    userId: id,
    startedAt: isoDateTime,
    workedOn: day,
    stageId: id.nullable(),
  }),
  /**
   * A running timer stopped. `pieces`: what it was saved as, one row per day of the company's
   * time zone (spec §15); the first is the entry itself, the others new rows with their ids.
   * `switchedToTaskId` / `switchedToTaskNumber`: with `reason: 'switched'`, the task the person
   * played instead (since 2026-11-29; older switched stops do not name it).
   */
  'time_entry.stopped': z.strictObject({
    taskId: id,
    userId: id,
    reason: z.enum(timerStopReasons),
    switchedToTaskId: id.optional(),
    switchedToTaskNumber: z.number().int().positive().optional(),
    endedAt: isoDateTime,
    pieces: z
      .array(
        z.strictObject({
          entryId: id,
          startedAt: isoDateTime,
          endedAt: isoDateTime,
          workedOn: day,
          durationSeconds: z.number().int().nonnegative(),
        }),
      )
      .min(1),
  }),
  /** Time added or removed by hand (Ajustar), or brought by the importer. */
  'time_entry.added': created({
    taskId: id,
    userId: id,
    source: z.enum(timeEntrySources),
    workedOn: day,
    durationSeconds: recordedSeconds,
    note: z.string().max(TIME_NOTE_MAX).nullable(),
    stageId: id.nullable(),
    /** A Runrun.it work period's clock times, when the importer brought one (since 2026-12-10). */
    startedAt: isoDateTime.nullable().optional(),
    endedAt: isoDateTime.nullable().optional(),
  }),
  /** A manual entry changed: only the fields that did. */
  'time_entry.updated': updated(
    {
      workedOn: day,
      durationSeconds: entrySeconds,
      note: z.string().max(TIME_NOTE_MAX).nullable(),
    },
    { taskId: id, userId: id },
  ),
  /**
   * A manual entry removed, or an imported one replaced by `pnpm time:reimport` (`source:
   * 'imported'`, since 2026-12-10); `before` keeps what it was. Only imported totals may be
   * longer than a day.
   */
  'time_entry.deleted': z
    .strictObject({
      taskId: id,
      userId: id,
      source: z.enum(timeEntrySources).optional(),
      before: z.strictObject({
        workedOn: day,
        durationSeconds: recordedSeconds,
        startedAt: isoDateTime.nullable().optional(),
        endedAt: isoDateTime.nullable().optional(),
        stageId: id.nullable().optional(),
        note: z.string().max(TIME_NOTE_MAX).nullable().optional(),
      }),
    })
    .refine(
      (payload) =>
        payload.source === 'imported' ||
        entrySeconds.safeParse(payload.before.durationSeconds).success,
      { error: 'Only an imported entry can have been longer than a day' },
    ),

  'user.day_justified': z.strictObject({
    workedOn: day,
    before: z.strictObject({ reason: z.string().nullable(), details: z.string() }).nullable(),
    after: z.strictObject({ reason: z.string().nullable(), details: z.string() }),
  }),

  // In-app notifications (spec §26). Entity: the notification. Written by the worker as the
  // system, `causationId` = `sourceEventId`, the event that called for it.

  'notification.created': created({
    userId: id,
    kind: z.enum(notificationKinds),
    taskId: id,
    /** Who did what is being told; null for a reminder (`followup_pending`) or a non-person. */
    actorId: id.nullable(),
    sourceEventId: id,
    /**
     * `{ commentId }` for comment and mention, `{ followupId }` for followup_pending,
     * `{ automationId }` for automation, `{ note }` for shared (the sender's note), else `{}`.
     */
    data: z.strictObject({
      commentId: id.optional(),
      followupId: id.optional(),
      automationId: id.optional(),
      note: text(TASK_SHARE_NOTE_MAX).optional(),
    }),
  }),
  /** The recipient read it (one by one, or all at once: one event each). */
  'notification.read': updated({ readAt: isoDateTime.nullable() }),

  // The error registry (schemas/error-report.ts). Entity: the error group. Recording an error is
  // not a domain change and writes no event (errors could otherwise flood this permanent table);
  // only an admin moving a group between open, resolved and ignored does, and the system
  // reopening a resolved group that happens again.

  'error_group.updated': updated({ status: z.enum(errorGroupStatuses) }),

  // Relatórios › Personalizados (schemas/custom-report.ts). Entity: the saved report. Its author is
  // the event's actor. A run is a `custom_report_run`: the run's own id, since a Testar of SQL not
  // saved yet has no report. Runs carry no rows, only how many and how long.

  'custom_report.created': created(customReportFields),
  'custom_report.updated': updated(customReportFields),
  'custom_report.deleted': z.strictObject({ before: z.strictObject(customReportFields) }),
  'custom_report_run.recorded': z.strictObject({
    reportId: id.nullable(),
    isTest: z.boolean(),
    outcome: z.enum(customReportRunOutcomes),
    rowCount: z.number().int().min(0),
    isTruncated: z.boolean(),
    durationMilliseconds: z.number().int().min(0),
  }),

  // Sessions and API tokens. Entity: the session / the API token, by its id. The token and its
  // hash never appear in a payload.

  /** A login. */
  'session.created': created({ userId: id, expiresAt: isoDateTime }),
  /** The sliding expiry moved forward. */
  'session.updated': updated({ expiresAt: isoDateTime }),
  /** A logout. The live relay closes the session's open connections when it sees this. */
  'session.revoked': z.strictObject({ userId: id }),

  /** `explicitValue` says the token's value was chosen by an admin instead of generated. */
  'api_token.created': created({
    kind: z.enum(['personal', 'service']),
    userId: id.nullable(),
    name,
    scopes: z.array(z.string().min(1).max(64)),
    explicitValue: z.boolean(),
  }),
  /** The live relay closes the token's open connections when it sees this. */
  'api_token.revoked': z.strictObject({
    kind: z.enum(['personal', 'service']),
    userId: id.nullable(),
  }),
} as const;

export type EventType = keyof typeof eventPayloads;

export const eventTypes = Object.keys(eventPayloads) as EventType[];

/** The payload of one event type, e.g. `EventPayload<'task.moved'>`. */
export type EventPayload<T extends EventType = EventType> = z.infer<(typeof eventPayloads)[T]>;

export function isEventType(value: string): value is EventType {
  return Object.hasOwn(eventPayloads, value);
}

/** A row of the `events` table as the worker and the live feed read it. */
export type StoredEvent = {
  id: string;
  /** Insert order. Commit order can differ slightly between entities, never within one. */
  seq: number;
  companyId: string;
  type: EventType;
  entityType: string;
  entityId: string;
  actorType: Actor['kind'];
  actorId: string;
  /** The event that caused this one (rule chains), or null. */
  causationId: string | null;
  /**
   * The automation (personal or board rule) whose run wrote it, or null. Personal rules never
   * react to these; board rules do, within the loop limits (cross-board-chain.md §6).
   */
  automationId?: string | null;
  payload: unknown;
  occurredAt: Date;
  dispatchedAt: Date | null;
};
