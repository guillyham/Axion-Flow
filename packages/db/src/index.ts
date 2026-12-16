export {
  connectionDb,
  createDb,
  duplicateEntryKey,
  isDuplicateEntryError,
  openConnections,
  SERVICE_IDLE_TIMEOUT_MS,
} from './client.js';
export type { Db, PoolClient, Tx } from './client.js';
export { editedMigrations, type AppliedMigration } from './edited-migrations.js';
export { migrationsFolder, runMigrations } from './migrate.js';
export { lastAppliedMigration } from './applied-migration.js';
export { createCustomReportRunner } from './custom-report-runner.js';
export { setUpReportReader } from './report-reader.js';
export type {
  CustomReportParameter,
  CustomReportRun,
  CustomReportRunner,
  CustomReportRunnerOptions,
} from './custom-report-runner.js';
export {
  builtInProfileId,
  defaultGrantsOf,
  grantOfRow,
  grantsOfProfile,
  insertBuiltInProfiles,
  permissionsOfUser,
} from './permission-profiles.js';
export type { BuiltInProfileIds } from './permission-profiles.js';
export * from './schema/index.js';
export { assertServerSupported, UnsupportedServerError } from './server-check.js';
export {
  administersEverythingTeamOpens,
  assertCanSee,
  boardAdminIdsAmong,
  canAdminBoard,
  isBoardAdmin,
  canSee,
  canSeeOwnApiCredentials,
  canSeeBoard,
  canEditTask,
  editableTaskIds,
  editableTasks,
  canGrantTaskEdit,
  canSeeBoardOfTask,
  canSeeClientsAndProjects,
  canManageBackups,
  canManageEmailSettings,
  canSeeCustomReport,
  canSeeCustomReports,
  canSeeActivityLog,
  canSeeErrorRegistry,
  canSeePermissionProfiles,
  canSeeIntegrationSettings,
  canSeeIntegrationBot,
  canSeeWebhook,
  canSeeDeletedTaskNotice,
  canSeeArchivedJustificationReasons,
  canSeeJustificationReasons,
  canSeeTags,
  canSeeTask,
  canSeeTaskTypes,
  activePeopleWhoSeeBoard,
  seesEveryTask,
  actorsWhoSeeBoard,
  actorsWhoSeeTask,
  userCanSeeBoard,
  userCanSeeTask,
  visibleAttachmentIds,
  visibleTimeEntryIds,
  visibleTimeJustificationUserId,
  visibleBoardIds,
  visibleClientIds,
  visibleCommentIds,
  visibleErrorGroupIds,
  visibleFollowupIds,
  visibleNotificationIds,
  visibleNotifications,
  visibleProjectIds,
  visibleStageIds,
  visibleTaskIds,
  visibleTasks,
  visibleTasksForScans,
  visibleTasksOfBoard,
  visibleTeamIds,
  visibleUserIds,
} from './visibility.js';
export type { VisibleKind } from './visibility.js';
export {
  fieldsLockedWhenFinished,
  finishedStageIds,
  isFinishedStage,
  isInFinishedStage,
  lockedChangesAmong,
  lockedFieldsAmong,
} from './editability.js';
export type { FieldLockedWhenFinished } from './editability.js';

export { canUseBotMcp } from './visibility.js';

export { foldedLike } from './text-search.js';
