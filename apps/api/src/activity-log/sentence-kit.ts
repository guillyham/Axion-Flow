// The pieces every activity log sentence is built with (sentences.ts): who and what an event
// names, looked up by kind, and the sentence itself, an i18n key and its values.
import type { ActivityLogDescription, ActivityLogEventType, EventPayload } from '@rr/shared';

/** The kinds of things a sentence names by id, each looked up in its own table (names.ts). */
export const nameKinds = [
  'person',
  'team',
  'board',
  'stage',
  'taskType',
  'project',
  'client',
  'profile',
  'tag',
  'justificationReason',
  'webhook',
  'apiToken',
  'customReport',
  'boardAutomation',
  'holiday',
] as const;
export type NameKind = (typeof nameKinds)[number];

/** The name of a thing by its id, or null when it cannot be found any more. */
export type NameLookup = { name(kind: NameKind, id: string): string | null };

/** What a sentence is built from besides the payload: the event's entity, and names. */
export type SentenceContext = NameLookup & { entityId: string };

type SentenceBuilder<Type extends ActivityLogEventType> = (
  payload: EventPayload<Type>,
  context: SentenceContext,
) => ActivityLogDescription;

/** A sentence builder for each of some event types. */
export type SentenceBuilders<Types extends ActivityLogEventType> = {
  [Type in Types]: SentenceBuilder<Type>;
};

export function sentence(key: string, values: ActivityLogDescription['values'] = {}) {
  return { key, values };
}

/** The changed fields of an `*.updated` payload, by name. */
export function changedFields(payload: { after: object }): Set<string> {
  return new Set(Object.keys(payload.after));
}

/** `YYYY-MM-DD` as people in Brazil write a day: `DD/MM/YYYY`. */
export function dayText(day: string): string {
  const [year, month, date] = day.split('-');
  return `${date}/${month}/${year}`;
}
