// The Descrição of Configurações › Log de atividades: one pt-BR sentence per event, as an i18n
// key under `activityLog.description` (apps/web/src/i18n/pt-BR.json) and its values, which are
// names, never ids. The web app translates it, as it does the task's Registro
// (apps/web/src/task/logSentences.ts); here the server builds it, because the log names people,
// boards and teams the browser has no list of, deleted ones too, and it never sends raw payloads.
//
// Each area's builders are in their own file; together they must cover every listed type
// (SentenceBuilders is checked against ActivityLogEventType), so a type added to
// packages/shared/src/activity-log.ts without a sentence does not compile.
import type { ActivityLogDescription, ActivityLogEventType, EventPayload } from '@rr/shared';
import { boardSentences } from './board-sentences.js';
import { companySentences } from './company-sentences.js';
import { peopleSentences } from './people-sentences.js';
import type { NameKind, NameLookup, SentenceBuilders } from './sentence-kit.js';

export type { NameKind, NameLookup } from './sentence-kit.js';

const SENTENCES: SentenceBuilders<ActivityLogEventType> = {
  ...peopleSentences,
  ...boardSentences,
  ...companySentences,
};

/** An event as the log reads it. */
export type ActivityEvent = { type: ActivityLogEventType; entityId: string; payload: unknown };

/** The event's Descrição, with names from `names`. */
export function describeActivity(event: ActivityEvent, names: NameLookup): ActivityLogDescription {
  const build = SENTENCES[event.type] as (
    payload: EventPayload<ActivityLogEventType>,
    context: NameLookup & { entityId: string },
  ) => ActivityLogDescription;
  return build(event.payload as EventPayload<ActivityLogEventType>, {
    entityId: event.entityId,
    name: (kind, id) => names.name(kind, id),
  });
}

export type NameReference = { kind: NameKind; id: string };

/**
 * The names the event's sentence asks for, so a page's names are looked up together before its
 * sentences are written (names.ts). Found by building the sentence once with a lookup that
 * writes down what it is asked, so the list can never drift from the sentences.
 */
export function namesNeededBy(event: ActivityEvent): NameReference[] {
  const asked: NameReference[] = [];
  describeActivity(event, {
    name: (kind, id) => {
      asked.push({ kind, id });
      return null;
    },
  });
  return asked;
}
