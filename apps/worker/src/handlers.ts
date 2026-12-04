// The handlers the worker runs for every event, in this order.
//
// To add one (a rule engine, webhooks, …): write an `EventHandler` and add it to the array in
// `createHandlers`. A handler gets every event of every type and company and picks what it cares
// about. It must tolerate the same event twice (delivery is at least once; `event.id` identifies
// it), and while it throws, no later event is dispatched: throw only for failures worth retrying.
import type { Db } from '@rr/db';
import type { FileStore } from '@rr/api/src/files/store.js';
import { createBoardAutomationHandler } from './board-automations.js';
import { createFileCleanupHandler } from './files.js';
import { createNotificationHandler } from './notifications.js';
import { createPersonalAutomationHandler } from './personal-automations.js';
import { createSearchIndexHandler } from './search-index.js';
import { createWebhookHandler } from './webhooks.js';
import type { DispatcherLogger, EventHandler } from './outbox.js';

/** Logs the type and id of each event. */
export function createLogHandler(logger: DispatcherLogger): EventHandler {
  return {
    name: 'log',
    async handle(event) {
      logger.info('event dispatched', { eventType: event.type, eventId: event.id });
    },
  };
}

export function createHandlers(deps: {
  logger: DispatcherLogger;
  db: Db;
  files: FileStore;
}): EventHandler[] {
  return [
    createLogHandler(deps.logger),
    createSearchIndexHandler(deps),
    createNotificationHandler({ db: deps.db }),
    createPersonalAutomationHandler({ db: deps.db }),
    createBoardAutomationHandler({ db: deps.db }),
    createFileCleanupHandler(deps),
    createWebhookHandler({ db: deps.db }),
  ];
}
