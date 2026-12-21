// Configurações › Log de atividades (owner request 2026-12-10, like Runrun.it's "Log de
// atividades"): what administrators did to the company, read from the permanent `events` table.
// This module is the one place that says which events the log lists and under which Ação.
//
// The log lists administrative and destructive actions, never the daily work on tasks (moves,
// edits, comments, time): people, profiles and teams; deleted tasks; boards, stages and access;
// rules and automations; projects, clients, types, tags and the reasons a day is justified with;
// company settings, backups and integrations; and custom reports.
//
// What the Runrun.it importer wrote is not on the screen (owner, 2026-12-10: "not useful"): an
// import is thousands of lines that nobody here did. The history keeps them, and spreadsheets
// still find the company's lists it brought in, under `imported` (`report_activity_log`).
//
// Left out on purpose: the board work an ordinary member does all day (sprint participants, the
// Organizar coluna order), personal settings (preferences, favourites, schedules, time off,
// personal automations), sessions, notifications, rule runs, webhook deliveries and the
// worker's backup runs, its removal of old backups included (ruling R8).
import { z } from 'zod';
import type { EventType } from './events.js';
import { numberedPage, pageNumber } from './schemas/numbered-pages.js';

/** Each Ação of the log, with the event types it covers. Key order is the filter's order. */
export const ACTIVITY_LOG_ACTIONS = {
  userCreated: ['user.created'],
  userChanged: [
    'user.updated',
    'user.profile_assigned',
    'user.password_reset',
    'user.password_set',
  ],
  userDeleted: ['user.deleted', 'user.merged'],
  profileCreated: ['permission_profile.created'],
  profileChanged: ['permission_profile.updated'],
  profileDeleted: ['permission_profile.deleted'],
  teamCreated: ['team.created'],
  teamChanged: ['team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set'],
  teamDeleted: ['team.deleted'],
  taskDeleted: ['task.deleted'],
  boardCreated: ['board.created'],
  boardChanged: [
    'board.updated',
    'board.team_added',
    'board.team_removed',
    'board.member_added',
    'board.member_removed',
  ],
  boardDeleted: ['board.deleted'],
  stageCreated: ['board.stage_created'],
  stageChanged: ['board.stage_updated'],
  stageDeleted: ['board.stage_removed'],
  rulesChanged: [
    'board.chain_rules_set',
    'board.column_rule_created',
    'board.column_rule_updated',
    'board.column_rule_deleted',
    'board.automation_created',
    'board.automation_updated',
    'board.automation_deleted',
  ],
  projectCreated: ['project.created'],
  projectChanged: ['project.updated'],
  clientCreated: ['client.created'],
  clientChanged: ['client.updated'],
  taskTypeCreated: ['task_type.created'],
  taskTypeChanged: ['task_type.updated'],
  tagCreated: ['tag.created'],
  tagChanged: ['tag.updated'],
  justificationReasonCreated: ['justification_reason.created'],
  justificationReasonChanged: ['justification_reason.updated'],
  companyChanged: [
    'company.created',
    'company.updated',
    'company.holiday_added',
    'company.holiday_updated',
    'company.holiday_removed',
    'company.email_settings_saved',
    // Backups: what administrators do in Configurações › Backup. The worker's progress (started,
    // succeeded, failed, copies) and its removal of old backups (ACTIVITY_LOG_LEFT_OUT_VALUES)
    // are left out: they are the same every night, and the tab and its "!" tell how backups go.
    'backup.settings_saved',
    'backup.destination_saved',
    'backup.destination_removed',
    'backup.requested',
    'backup.deleted',
    'backup.downloaded',
    'backup.installation_adopted',
    'backup.restored',
  ],
  integrationsChanged: [
    'webhook.created',
    'webhook.updated',
    'api_token.created',
    'api_token.revoked',
    'user.api_credentials_created',
    'user.api_credentials_regenerated',
  ],
  customReportsChanged: ['custom_report.created', 'custom_report.updated', 'custom_report.deleted'],
  imported: [
    'user.imported',
    'team.imported',
    'client.imported',
    'project.imported',
    'board.imported',
    'board.stage_imported',
    'task_type.imported',
  ],
} as const satisfies Record<string, readonly EventType[]>;

export type ActivityLogAction = keyof typeof ACTIVITY_LOG_ACTIONS;
/** An event type the log lists. */
export type ActivityLogEventType = (typeof ACTIVITY_LOG_ACTIONS)[ActivityLogAction][number];
export const activityLogActions = Object.keys(ACTIVITY_LOG_ACTIONS) as ActivityLogAction[];
/** The actions the screen offers as a filter: all but the import's, whose events it leaves out. */
export const activityLogScreenActions = activityLogActions.filter(
  (action) => action !== 'imported',
);

/** Every event type the log lists, in the order of the actions. */
export const ACTIVITY_LOG_EVENT_TYPES: readonly ActivityLogEventType[] =
  Object.values(ACTIVITY_LOG_ACTIONS).flat();

/**
 * Types listed only when one of these fields changed. `user.updated` is also a person's own
 * language or time zone (Meu perfil), `board.stage_updated` also a column dragged to another
 * place, and `justification_reason.updated` also a reason moved in the list (one event per reason
 * that moved): none is an administrative change.
 */
export const ACTIVITY_LOG_CHANGED_FIELDS: Partial<Record<EventType, readonly string[]>> = {
  'user.updated': ['name', 'username', 'email', 'isActive'],
  'board.stage_updated': ['name', 'timeBehaviour', 'isAborted', 'isOrganizedAutomatically'],
  'justification_reason.updated': ['name', 'isArchived'],
};

/**
 * Types listed except when a payload field holds one of these values. `backup.deleted` is also
 * the worker's removal of the backups past Manter os últimos (`reason: 'retention'`), every night
 * once that many are kept: ruling R8 keeps the worker's routine out of the log. An
 * administrator's Excluir stays, and so do the backups Ativar backups neste servidor leaves out.
 */
export const ACTIVITY_LOG_LEFT_OUT_VALUES: Partial<
  Record<EventType, { field: string; values: readonly string[] }>
> = {
  'backup.deleted': { field: 'reason', values: ['retention'] },
};

/** The Ação an event type is listed under; undefined for a type the log does not list. */
export function activityLogActionOf(type: string): ActivityLogAction | undefined {
  return activityLogActions.find((action) =>
    (ACTIVITY_LOG_ACTIONS[action] as readonly string[]).includes(type),
  );
}

export const ACTIVITY_LOG_PAGE_SIZE = 25;

/** Who the log filter asks for: a person's (or bot's) id, or `system` for our own code. */
export const ACTIVITY_LOG_SYSTEM_ACTOR = 'system';

const day = z.iso.date();

export const activityLogQuery = z.object({
  page: pageNumber,
  sort: z.enum(['newest', 'oldest']).default('newest'),
  action: z.enum(activityLogActions as [ActivityLogAction, ...ActivityLogAction[]]).optional(),
  /** A user id, or `system`. */
  actor: z.string().min(1).max(64).optional(),
  /** The period, as days of the company's time zone, both included. */
  from: day.optional(),
  to: day.optional(),
});
export type ActivityLogQuery = z.infer<typeof activityLogQuery>;

/**
 * Who did it: a person or bot by name, an integration's API token by name, or our own code
 * (`system`: a board rule, a repair). `name` is null when the name is lost.
 */
const activityLogActor = z.object({
  kind: z.enum(['person', 'integration', 'system']),
  name: z.string().nullable(),
});

/**
 * The Descrição: an i18n key under `activityLog.description` and its values, already names, never
 * ids. A null value is a name that could not be found (the web says so in words).
 */
export const activityLogDescription = z.object({
  key: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
});
export type ActivityLogDescription = z.infer<typeof activityLogDescription>;

export const activityLogEntry = z.object({
  id: z.string(),
  occurredAt: z.string(),
  actor: activityLogActor,
  action: z.enum(activityLogActions as [ActivityLogAction, ...ActivityLogAction[]]),
  description: activityLogDescription,
});
export type ActivityLogEntry = z.infer<typeof activityLogEntry>;

export const activityLogResponse = numberedPage(activityLogEntry).extend({
  /** The company's time zone: the Data column is written in it. */
  timeZone: z.string(),
});
export type ActivityLogResponse = z.infer<typeof activityLogResponse>;
