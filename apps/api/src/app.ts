import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import { assertServerSupported, type Db } from '@rr/db';
import type { Config } from '@rr/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler } from 'fastify-type-provider-zod';
import { API_PREFIX } from './api-prefix.js';
import { authPlugin } from './auth/plugin.js';
import { askRoutes } from './routes/ask.js';
import { createQuestionQueue } from './questions/question-limits.js';
import { passOnQuestionRoutes } from './questions/pass-on-question.js';
import { ClosedApp, refuseWhileClosed } from './restore/closed-app.js';
import { passOnRestoreRoutes, passOnToRestore } from './restore/pass-on-restore.js';
import { RESTORE_PATH } from './routes/restore.js';
import { createRemoteEmbedder } from './questions/remote-embedder.js';
import { createDefaultSignal } from './search/default-signal.js';
import { createLocalEmbedder, type Embedder } from './search/embedding.js';
import type { TaskSearchSignal } from './search/task-search-signal.js';
import { mcpRoutes } from './routes/mcp.js';
import { integrationRoutes } from './routes/integrations.js';
import { webhookRoutes } from './routes/webhooks.js';
import { GuardRegistry } from './commands/guards.js';
import { FileStore } from './files/store.js';
import { recordServerError } from './errors/server-errors.js';
import { acceptEmptyBodyWithoutContentType } from './http/empty-body.js';
import { registerErrorHandling, zodValidatorCompiler } from './http/errors.js';
import { errorLogSerializer, requestLogSerializer } from './http/log.js';
import { registerOpenApi } from './http/openapi.js';
import { sprintCapacityRoutes } from './routes/sprint-capacity.js';
import { teamTaskTypesRoutes } from './routes/team-task-types.js';
import { LIVE_MAX_PAYLOAD, liveRoutes, type LiveOptions } from './realtime/ws.js';
import { attachmentRoutes } from './routes/attachments.js';
import { authRoutes } from './routes/auth.js';
import { boardRoutes } from './routes/boards.js';
import { stageOrganizeRoutes } from './routes/stage-organize.js';
import { boardChartRoutes } from './routes/board-charts.js';
import { boardTeamRoutes } from './routes/board-teams.js';
import { taskFollowerRoutes } from './routes/task-followers.js';
import { taskShareRoutes } from './routes/task-shares.js';
import { recentTaskRoutes } from './routes/recent-tasks.js';
import { chainRuleRoutes } from './routes/chain-rules.js';
import { boardAutomationRoutes } from './routes/board-automations.js';
import { columnRuleRoutes } from './routes/column-rules.js';
import { clientRoutes } from './routes/clients.js';
import { commentRoutes } from './routes/comments.js';
import { backupsRoutes } from './routes/backups.js';
import { emailSettingsRoutes } from './routes/email-settings.js';
import { activityLogRoutes } from './routes/activity-log.js';
import { importRoutes } from './routes/imports.js';
import { ImportRuns } from './imports/import-runs.js';
import type { RunrunitImportOptions } from './imports/runrunit-import-job.js';
import { errorReportRoutes } from './routes/error-reports.js';
import { healthRoutes } from './routes/health.js';
import { reportRoutes } from './routes/reports.js';
import { customReportRoutes } from './routes/custom-reports.js';
import { meRoutes } from './routes/me.js';
import { myProfileRoutes } from './routes/my-profile.js';
import { notificationRoutes } from './routes/notifications.js';
import { permissionProfileRoutes } from './routes/permission-profiles.js';
import { projectRoutes } from './routes/projects.js';
import { taskTableRoutes } from './routes/task-table.js';
import { taskFilterOptionsRoutes } from './routes/task-filter-options.js';
import { projectFilesZipRoutes } from './routes/project-files-zip.js';
import { projectTaskExportRoutes } from './routes/project-task-export.js';
import { holidayRoutes } from './routes/holidays.js';
import { taskReopenRoutes } from './routes/task-reopen.js';
import { boardBlockedCountRoutes } from './routes/board-blocked-count.js';
import { taskHistoryRoutes } from './routes/task-history.js';
import { taskLogRoutes } from './routes/task-log.js';
import { justificationReasonRoutes } from './routes/justification-reasons.js';
import { tagRoutes } from './routes/tags.js';
import { createServerReader } from './performance/server-reading.js';
import { LagLog } from './performance/lag-log.js';
import { watchForLag } from './performance/lag-watch.js';
import { readRunningQueries } from './performance/running-queries.js';
import { slowLoadRoutes } from './routes/slow-loads.js';
import { taskLinkRoutes } from './routes/task-links.js';
import { taskTypeRoutes } from './routes/task-types.js';
import { searchRoutes } from './routes/search.js';
import { taskCardRoutes } from './routes/task-cards.js';
import { taskRowRoutes } from './routes/task-rows.js';
import { taskRoutes } from './routes/tasks.js';
import { descriptionEditRoutes } from './routes/description-edit.js';
import { teamRoutes } from './routes/teams.js';
import { timeRoutes } from './routes/time.js';
import { timeJustificationRoutes } from './routes/time-justifications.js';
import { tokenRoutes } from './routes/tokens.js';
import { userRoutes } from './routes/users.js';
import { workScheduleRoutes } from './routes/work-schedules.js';
import { personalAutomationRoutes } from './routes/personal-automations.js';

export type AppDeps = {
  taskSearchSignal?: TaskSearchSignal;
  /**
   * What turns questions and passages into vectors for search by meaning. Default: the questions
   * program when RR_QUESTIONS_URL is set, else the local E5 model. Tests give a fake one.
   */
  embedder?: Embedder;
  db: Db;
  config: Config;
  /** The clock. Tests pass their own; default is the real time. */
  now?: () => Date;
  /**
   * The rules that can flag or block a task being created or moved. The automation engine
   * registers them; default is none.
   */
  guards?: GuardRegistry;
  /** The live relay (`/api/v1/live`): another event feed, or shorter intervals for tests. */
  live?: LiveOptions;
  /** Where log lines go instead of stdout. Tests read the log through it. */
  logStream?: { write(line: string): void };
  /** Where uploaded files are kept. Default: a store in `config.filesDir`. */
  files?: FileStore;
  /** How long one custom report run may take. Default 30 s; tests use less. */
  customReportTimeoutMilliseconds?: number;
  /**
   * Where Configurações › Importar reads from: tests and the e2e server give a fake Runrun.it.
   * Default: the real Runrun.it API, with its answers kept in `config.runrunitDir`.
   */
  imports?: { runrunit?: Omit<RunrunitImportOptions, 'dir'> };
  /**
   * Called once a restore has replaced the database: this process must start anew. Until it does
   * the app stays closed.
   */
  onDatabaseReplaced?: () => void;
};

/** What every route plugin receives (with `now` and `guards` always set). */
export type RouteDeps = Required<
  Pick<AppDeps, 'db' | 'config' | 'now' | 'guards' | 'taskSearchSignal'>
>;

export { API_PREFIX };

declare module 'fastify' {
  interface FastifyInstance {
    /** Every route registered so far, with its full path (`/api/v1/auth/login`). */
    routeTable: ReadonlyArray<{ method: string; url: string }>;
  }
}

/**
 * Builds the HTTP app without starting it (`app.listen` is the caller's; `app.inject` works as is).
 * Refuses (`UnsupportedServerError`) when the database server is not PostgreSQL 17.
 * Closing the app does not close `deps.db`.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  await assertServerSupported(deps.db);

  const { questionsUrl } = deps.config;
  const embedder =
    deps.embedder ?? (questionsUrl ? createRemoteEmbedder(questionsUrl) : createLocalEmbedder());
  const routeDeps: RouteDeps = {
    db: deps.db,
    config: deps.config,
    now: deps.now ?? (() => new Date()),
    guards: deps.guards ?? new GuardRegistry(),
    taskSearchSignal:
      deps.taskSearchSignal ?? (await createDefaultSignal(deps.db, embedder)).signal,
  };

  const app = Fastify({
    // The client address (request.ip: login throttle, logs) comes from X-Forwarded-For only for
    // the hops that are trusted proxies (TRUST_PROXY; default the private networks, where the
    // bundled nginx runs). A client connecting from anywhere else is its own address, whatever
    // header it sends.
    trustProxy: deps.config.trustedProxies.length > 0 ? deps.config.trustedProxies : false,
    logger:
      deps.config.nodeEnv === 'test'
        ? false
        : {
            // The log never holds a `?token=` value nor a failed query's values (see http/log.ts).
            serializers: { req: requestLogSerializer, err: errorLogSerializer },
            ...(deps.logStream ? { stream: deps.logStream } : {}),
          },
  });

  app.addHook('onClose', async () => embedder.close?.());

  const lagLog = startLagLog(app, deps);

  const routeTable: { method: string; url: string }[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) routeTable.push({ method, url: route.url });
  });

  // Routes declare Zod schemas under `schema` (body, params, querystring, response), typed through
  // `fastify-type-provider-zod`. Requests are checked here rather than by the provider's own
  // compiler, so bad input leaves as the same `validation` error the command bus gives.
  app.setValidatorCompiler(zodValidatorCompiler);
  // Only what the response schema names leaves the server; anything else is a bug (500).
  app.setSerializerCompiler(serializerCompiler);

  // Every unhandled error is recorded in the error registry (apps/api/src/errors/).
  registerErrorHandling(app, (error, request, statusCode) =>
    recordServerError(deps.db, routeDeps.now, error, request, statusCode),
  );

  // Bodyless POSTs that a proxy forwarded chunked still reach their route (empty-body.ts).
  acceptEmptyBodyWithoutContentType(app);

  // Before the routes: the OpenAPI document only knows routes registered after it.
  await registerOpenApi(app);

  // Before the routes: a `{ websocket: true }` route only works when registered after it. And before
  // anything that may refuse a request: it ends the connection of a refused WebSocket, which would
  // otherwise stay open and hold up the process when it stops.
  await app.register(websocket, { options: { maxPayload: LIVE_MAX_PAYLOAD } });
  // One import at a time in this process; closing the app stops the one going.
  const importRuns = new ImportRuns();
  app.addHook('onClose', async () => importRuns.close());
  const closedApp = closeWhileRestoring(app, deps, importRuns);
  await app.register(cookie);
  await app.register(authPlugin, routeDeps);

  await app.register(healthRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(reportRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(customReportRoutes, {
    ...routeDeps,
    ...(deps.customReportTimeoutMilliseconds === undefined
      ? {}
      : { customReportTimeoutMilliseconds: deps.customReportTimeoutMilliseconds }),
    prefix: API_PREFIX,
  });
  await app.register(authRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(mcpRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(integrationRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(webhookRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(meRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(tokenRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(userRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(workScheduleRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(personalAutomationRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(permissionProfileRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(teamRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(teamTaskTypesRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(sprintCapacityRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(clientRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(projectRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskTableRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskFilterOptionsRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(projectTaskExportRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(holidayRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(boardRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(stageOrganizeRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(boardTeamRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(boardChartRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskFollowerRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskShareRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(recentTaskRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(chainRuleRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(columnRuleRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(boardAutomationRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskCardRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskRowRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(descriptionEditRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskLogRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskHistoryRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskLinkRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskTypeRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(tagRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(justificationReasonRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(timeRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(timeJustificationRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(commentRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(taskReopenRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(boardBlockedCountRoutes, { ...routeDeps, prefix: API_PREFIX });
  const files = deps.files ?? new FileStore(deps.config.filesDir);
  await app.register(attachmentRoutes, { ...routeDeps, files, prefix: API_PREFIX });
  await app.register(projectFilesZipRoutes, { ...routeDeps, files, prefix: API_PREFIX });
  await app.register(myProfileRoutes, { ...routeDeps, files, prefix: API_PREFIX });
  await app.register(notificationRoutes, { ...routeDeps, prefix: API_PREFIX });
  if (questionsUrl) {
    await app.register(passOnQuestionRoutes, { questionsUrl, prefix: API_PREFIX });
  } else {
    const questionQueue = createQuestionQueue();
    await app.register(askRoutes, { ...routeDeps, questionQueue, prefix: API_PREFIX });
  }
  await app.register(searchRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(errorReportRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(slowLoadRoutes, { ...routeDeps, lagLog, prefix: API_PREFIX });
  await app.register(emailSettingsRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(backupsRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(passOnRestoreRoutes, {
    ...routeDeps,
    closedApp,
    importRuns,
    prefix: API_PREFIX,
  });
  await app.register(activityLogRoutes, { ...routeDeps, prefix: API_PREFIX });
  await app.register(importRoutes, {
    ...routeDeps,
    importRuns,
    runrunit: { ...deps.imports?.runrunit, dir: deps.config.runrunitDir },
    prefix: API_PREFIX,
  });
  await app.register(liveRoutes, { ...routeDeps, live: deps.live, prefix: API_PREFIX });

  return app;
}

/** While a backup is restored, refuses everything but the restore's own state (closed-app.ts). */
function closeWhileRestoring(
  app: FastifyInstance,
  deps: AppDeps,
  importRuns: ImportRuns,
): ClosedApp {
  const { restoreUrl, backupsDir } = deps.config;
  const closedApp = new ClosedApp({
    backupsDir,
    onClosed: () => {
      app.log.warn('a backup is being restored: the app is closed');
      for (const socket of app.websocketServer.clients) socket.terminate();
      // The start refuses while one is going; this is for one begun in that very moment.
      void importRuns.close();
    },
    ...(deps.onDatabaseReplaced ? { onReplaced: deps.onDatabaseReplaced } : {}),
  });
  refuseWhileClosed(app, {
    isClosed: () => closedApp.isClosed,
    statePath: `${API_PREFIX}${RESTORE_PATH}`,
    healthPath: `${API_PREFIX}/health`,
    answerState: (request, reply) => passOnToRestore(request, reply, restoreUrl),
  });
  // Without a restore program nothing here is ever restored.
  if (restoreUrl !== null) closedApp.start();
  app.addHook('onClose', async () => closedApp.stop());
  return closedApp;
}

/** Starts watching for lag and answers its log, or null when RR_LAG_LOG_DIR is unset. */
function startLagLog(app: FastifyInstance, deps: AppDeps): LagLog | null {
  if (deps.config.lagLogDir === null) return null;
  const lagLog = new LagLog({
    dir: deps.config.lagLogDir,
    warn: (err) => app.log.warn({ err }, 'the lag log cannot be written'),
  });
  const reader = createServerReader(deps.db.$client);
  watchForLag(app, {
    write: (entry) => lagLog.write(entry),
    read: () => reader.read(),
    runningQueries: () => readRunningQueries(deps.db),
  });
  app.addHook('onClose', async () => {
    reader.stop();
    await lagLog.close();
  });
  return lagLog;
}
