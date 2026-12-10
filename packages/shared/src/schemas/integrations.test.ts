// Which events a webhook may deliver. Its bot reads the entity again when the delivery is sent
// (apps/api/src/webhooks/project-entity.ts), so only entities with a public, visibility-checked
// answer belong in the list. People's time, accounts, rights and sign-ins never do.
import { eventTypes, type EventType } from '../events.js';
import { createWebhookBody, WEBHOOK_EVENT_TYPES } from './integrations.js';

/** How the words of an event type start when it is about a person's time, account or access. */
const PRIVATE_WORDS = [
  'time',
  'user',
  'permission',
  'profile',
  'justif',
  'session',
  'login',
  'password',
  'token',
  'credential',
  'secret',
  'security',
];

/** Any word of the type counts, so `task.time_logged` is as private as `time_entry.added`. */
const isPrivate = (type: string) =>
  type.split(/[._]/).some((word) => PRIVATE_WORDS.some((start) => word.startsWith(start)));

test('no event about time, people, rights, justifications or sign-ins is delivered', () => {
  expect(WEBHOOK_EVENT_TYPES.filter(isPrivate)).toEqual([]);
});

test('the private events are recognised by name, the ones of a later release included', () => {
  const ofToday: EventType[] = [
    'time_entry.added',
    'user.day_justified',
    'permission_profile.updated',
    'justification_reason.created',
    'session.created',
    'api_token.created',
  ];
  expect(eventTypes.filter(isPrivate)).toEqual(expect.arrayContaining(ofToday));
  for (const added of ['time_off.added', 'task.time_logged', 'board.permission_granted'])
    expect(isPrivate(added), added).toBe(true);
});

test('what is delivered is about these entities only, the ones a bot can read again', () => {
  const entities = new Set(WEBHOOK_EVENT_TYPES.map((type) => type.split('.')[0]));
  expect([...entities].sort()).toEqual([
    'attachment',
    'board',
    'client',
    'comment',
    'project',
    'task',
  ]);
});

test('a webhook may ask for every event at once, and for no more entries than that', () => {
  const body = { name: 'Tudo', url: 'https://receiver.example/hook', botUserId: 'A'.repeat(26) };
  const accepts = (types: string[]) =>
    createWebhookBody.safeParse({ ...body, eventTypes: types }).success;
  expect(accepts(WEBHOOK_EVENT_TYPES)).toBe(true);
  expect(accepts([...WEBHOOK_EVENT_TYPES, 'task.updated'])).toBe(false);
});

test('a webhook cannot be asked for an event that is never delivered', () => {
  const body = { name: 'Horas', url: 'https://receiver.example/hook', botUserId: 'A'.repeat(26) };
  const accepts = (type: string) =>
    createWebhookBody.safeParse({ ...body, eventTypes: [type] }).success;
  expect(accepts('task.updated')).toBe(true);
  expect(eventTypes.filter(isPrivate).filter(accepts)).toEqual([]);
});
