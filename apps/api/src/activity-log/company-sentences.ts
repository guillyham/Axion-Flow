// What the activity log says about the company's lists (projects, clients, task types, tags and
// the reasons a day is justified with), its settings and calendar, backups, integrations, custom
// reports, and what the Runrun.it importer brought in.
import type { BackupDeleteReason, EventPayload } from '@rr/shared';
import {
  changedFields,
  dayText,
  sentence,
  type NameKind,
  type SentenceBuilders,
  type SentenceContext,
} from './sentence-kit.js';

type CompanyTypes =
  | 'project.created'
  | 'project.updated'
  | 'client.created'
  | 'client.updated'
  | 'task_type.created'
  | 'task_type.updated'
  | 'tag.created'
  | 'tag.updated'
  | 'justification_reason.created'
  | 'justification_reason.updated'
  | 'company.created'
  | 'company.updated'
  | 'company.holiday_added'
  | 'company.holiday_updated'
  | 'company.holiday_removed'
  | 'company.email_settings_saved'
  | 'backup.settings_saved'
  | 'backup.destination_saved'
  | 'backup.destination_removed'
  | 'backup.requested'
  | 'backup.deleted'
  | 'backup.downloaded'
  | 'backup.installation_adopted'
  | 'backup.restored'
  | 'webhook.created'
  | 'webhook.updated'
  | 'api_token.created'
  | 'api_token.revoked'
  | 'user.api_credentials_created'
  | 'user.api_credentials_regenerated'
  | 'custom_report.created'
  | 'custom_report.updated'
  | 'custom_report.deleted'
  | 'user.imported'
  | 'team.imported'
  | 'client.imported'
  | 'project.imported'
  | 'board.imported'
  | 'board.stage_imported'
  | 'task_type.imported';

/** How the log says a backup left the list, by why it did. */
const BACKUP_DELETED_KEYS = {
  by_hand: 'backupDeleted',
  retention: 'backupDeletedByRetention',
  not_on_this_server: 'backupNotOnThisServer',
} as const satisfies Record<BackupDeleteReason, string>;

/** The keys of a list item's changes: renamed, an on/off field by its new value, or edited. */
type ListItemKeys = {
  renamed: string;
  /** `[field, key when it turned on, key when it turned off]`, the first that changed wins. */
  flags: [field: string, onKey: string, offKey: string][];
  edited: string;
};

/** A project, client, type, tag or reason changed: renamed, a flag switched, or something else. */
function listItemChange(
  payload: { before: { name?: string }; after: Record<string, unknown> & { name?: string } },
  /** The item's name now, asked only when the sentence names it (a rename carries both). */
  itemName: () => string | null,
  keys: ListItemKeys,
) {
  const changed = changedFields(payload);
  if (changed.has('name')) {
    return sentence(keys.renamed, {
      from: payload.before.name ?? null,
      to: payload.after.name ?? null,
    });
  }
  for (const [field, onKey, offKey] of keys.flags) {
    if (changed.has(field)) {
      return sentence(payload.after[field] === true ? onKey : offKey, { name: itemName() });
    }
  }
  return sentence(keys.edited, { name: itemName() });
}

/**
 * An importer event: created (`before` is null) or brought up to date by a later import. The
 * key says what it was (`importedUser`, `reimportedUser`); the name is the new one, or the
 * thing's name now.
 */
function importedThing(
  what: string,
  kind: NameKind,
  payload: { before: unknown; after: { name?: string } },
  context: SentenceContext,
  extra: Record<string, string | null> = {},
) {
  const name = payload.after.name ?? context.name(kind, context.entityId);
  const key = payload.before === null ? `imported${what}` : `reimported${what}`;
  return sentence(key, { name, ...extra });
}

type ImportedStage = EventPayload<'board.stage_imported'>;

export const companySentences: SentenceBuilders<CompanyTypes> = {
  'project.created': ({ after }, context) =>
    sentence('projectCreated', {
      name: after.name,
      client: context.name('client', after.clientId),
    }),

  'project.updated': (payload, context) =>
    listItemChange(payload, () => context.name('project', context.entityId), {
      renamed: 'projectRenamed',
      flags: [['isClosed', 'projectClosed', 'projectReopened']],
      edited: 'projectEdited',
    }),

  'client.created': ({ after }) => sentence('clientCreated', { name: after.name }),

  'client.updated': (payload, context) =>
    listItemChange(payload, () => context.name('client', context.entityId), {
      renamed: 'clientRenamed',
      flags: [['isActive', 'clientRestored', 'clientArchived']],
      edited: 'clientEdited',
    }),

  'task_type.created': ({ after }) => sentence('taskTypeCreated', { name: after.name }),

  'task_type.updated': (payload, context) =>
    listItemChange(payload, () => context.name('taskType', context.entityId), {
      renamed: 'taskTypeRenamed',
      flags: [['isHidden', 'taskTypeHidden', 'taskTypeShown']],
      edited: 'taskTypeEdited',
    }),

  'tag.created': ({ after }) => sentence('tagCreated', { name: after.name }),

  'tag.updated': (payload, context) =>
    listItemChange(payload, () => context.name('tag', context.entityId), {
      renamed: 'tagRenamed',
      flags: [['isArchived', 'tagArchived', 'tagRestored']],
      edited: 'tagEdited',
    }),

  'justification_reason.created': ({ after }) =>
    sentence('justificationReasonCreated', { name: after.name }),

  'justification_reason.updated': (payload, context) =>
    listItemChange(payload, () => context.name('justificationReason', context.entityId), {
      renamed: 'justificationReasonRenamed',
      flags: [['isArchived', 'justificationReasonArchived', 'justificationReasonRestored']],
      edited: 'justificationReasonEdited',
    }),

  'company.created': ({ after }) => sentence('companyCreated', { name: after.name }),

  // So far only cleaning stored text, by the system: a repair.
  'company.updated': ({ before, after }) =>
    sentence('companyRenamed', { from: before.name ?? null, to: after.name ?? null }),

  'company.holiday_added': ({ after }) =>
    sentence('holidayAdded', { name: after.name, day: dayText(after.holidayOn) }),

  'company.holiday_updated': ({ holidayId, after }, context) =>
    sentence('holidayUpdated', { name: after.name ?? context.name('holiday', holidayId) }),

  'company.holiday_removed': ({ before }) =>
    sentence('holidayRemoved', { name: before.name, day: dayText(before.holidayOn) }),

  'company.email_settings_saved': () => sentence('emailSettingsSaved'),

  // A new key is worth its own sentence: older backups still need the old one.
  'backup.settings_saved': ({ publicKey }) => {
    if (publicKey === 'added') return sentence('backupKeySet');
    if (publicKey === 'changed') return sentence('backupKeyChanged');
    if (publicKey === 'removed') return sentence('backupKeyRemoved');
    return sentence('backupSettingsSaved');
  },

  'backup.destination_saved': ({ name, isNew }) =>
    sentence(isNew ? 'backupDestinationAdded' : 'backupDestinationEdited', { name }),

  'backup.destination_removed': ({ before }) =>
    sentence('backupDestinationRemoved', { name: before.name }),

  'backup.requested': () => sentence('backupRequested'),

  'backup.deleted': ({ fileName, reason }) =>
    sentence(BACKUP_DELETED_KEYS[reason], { name: fileName }),

  'backup.downloaded': ({ fileName }) => sentence('backupDownloaded', { name: fileName }),

  'backup.installation_adopted': () => sentence('backupInstallationAdopted'),

  'backup.restored': ({ fileName, includesDatabase, restoredByName }) =>
    sentence(includesDatabase ? 'backupRestored' : 'backupFilesRestored', {
      name: fileName,
      person: restoredByName,
    }),

  'webhook.created': ({ after }) => sentence('webhookCreated', { name: after.name }),

  'webhook.updated': (payload, context) => {
    const name = context.name('webhook', context.entityId);
    if (changedFields(payload).has('isActive')) {
      return sentence(payload.after.isActive ? 'webhookEnabled' : 'webhookDisabled', { name });
    }
    return sentence('webhookEdited', { name });
  },

  'api_token.created': ({ after }) => sentence('apiTokenCreated', { name: after.name }),

  'api_token.revoked': (_payload, context) =>
    sentence('apiTokenRevoked', { name: context.name('apiToken', context.entityId) }),

  'user.api_credentials_created': (_payload, context) =>
    sentence('apiCredentialsCreated', { person: context.name('person', context.entityId) }),

  'user.api_credentials_regenerated': (_payload, context) =>
    sentence('apiCredentialsRegenerated', { person: context.name('person', context.entityId) }),

  'custom_report.created': ({ after }) => sentence('customReportCreated', { name: after.name }),

  'custom_report.updated': ({ after }, context) =>
    sentence('customReportUpdated', {
      name: after.name ?? context.name('customReport', context.entityId),
    }),

  'custom_report.deleted': ({ before }) => sentence('customReportDeleted', { name: before.name }),

  'user.imported': (payload, context) => importedThing('User', 'person', payload, context),
  'team.imported': (payload, context) => importedThing('Team', 'team', payload, context),
  'client.imported': (payload, context) => importedThing('Client', 'client', payload, context),
  'project.imported': (payload, context) => importedThing('Project', 'project', payload, context),
  'board.imported': (payload, context) => importedThing('Board', 'board', payload, context),
  'task_type.imported': (payload, context) =>
    importedThing('TaskType', 'taskType', payload, context),

  // The stage belongs to the board, the event's entity; its id is in the payload.
  'board.stage_imported': (payload: ImportedStage, context) => {
    const name = payload.after.name ?? context.name('stage', payload.stageId);
    const board = context.name('board', context.entityId);
    const key = payload.before === null ? 'importedStage' : 'reimportedStage';
    return sentence(key, { name, board });
  },
};
