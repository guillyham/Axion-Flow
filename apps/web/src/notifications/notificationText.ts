// The bell's sentence for each notification kind (plan W4; the API sends only the kind): "Rafael
// comentou em" and the task's number. It comes back in parts so the bell can set the person and
// the task number in bold, as board.dc.html does, while the i18n string still holds the word order.
// An `automation` notification names the person's own rule instead of a person ("Sua automação
// Responder quem me chama agiu em" and the task; plan 2026-12-03 automations batch 1), and a
// board rule's notification names that rule ("A automação do quadro … criou" and the task).
import type { NotificationResponse } from '@rr/shared';
import type { TFunction } from 'i18next';

export type SentencePart = { text: string; strong: boolean };

/** The placeholders the sentences use, each set in bold. */
const PLACEHOLDERS = /(\{\{person\}\}|\{\{task\}\}|\{\{automation\}\})/;

/** Splits a sentence like "{{person}} comentou em {{task}}" into plain and bold parts. */
function splitAtPlaceholders(sentence: string, values: Record<string, string>): SentencePart[] {
  const parts: SentencePart[] = [];
  for (const piece of sentence.split(PLACEHOLDERS)) {
    if (piece === '') continue;
    const value = values[piece];
    if (value === undefined) parts.push({ text: piece, strong: false });
    else parts.push({ text: value, strong: true });
  }
  return parts;
}

/** The kinds whose sentence names a rule (a person's own, or a board's). */
const RULE_KINDS = new Set<NotificationResponse['kind']>([
  'automation',
  'board_automation_created',
  'board_automation_missing_estimate',
  'board_automation_not_created',
]);

/** The sentence's key: a rule deleted since it acted has no name left to show. */
function sentenceKey(notification: NotificationResponse): string {
  if (RULE_KINDS.has(notification.kind) && !notification.automation?.name) {
    return `notifications.kind.${notification.kind}Deleted`;
  }
  return `notifications.kind.${notification.kind}`;
}

/** The sender's note of a share, in quotes, shown under the sentence; null for anything else. */
export function notificationNote(notification: NotificationResponse): string | null {
  if (notification.kind !== 'shared' || !notification.note) return null;
  return `“${notification.note}”`;
}

export function notificationParts(
  t: TFunction,
  notification: NotificationResponse,
): SentencePart[] {
  // The raw sentence, placeholders kept: interpolation would lose where the bold parts go.
  const sentence = t(sentenceKey(notification), {
    interpolation: { skipOnVariables: true },
    person: '{{person}}',
    task: '{{task}}',
    automation: '{{automation}}',
  });
  return splitAtPlaceholders(sentence, {
    '{{person}}': notification.actor?.name ?? t('notifications.someone'),
    '{{task}}': `#${notification.task.number}`,
    '{{automation}}': notification.automation?.name ?? '',
  });
}
