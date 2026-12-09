import type { NotificationResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { notificationNote, notificationParts } from './notificationText.js';

const notification = (
  kind: NotificationResponse['kind'],
  actor: NotificationResponse['actor'] = { id: 'u1', name: 'Rafael' },
  automation: NotificationResponse['automation'] = null,
): NotificationResponse => ({
  id: 'n1',
  kind,
  task: { number: 64004, title: 'Melhorias' },
  actor,
  commentId: null,
  automation,
  note: null,
  createdAt: '2026-11-28T13:12:00.000Z',
  readAt: null,
});

const sentence = (n: NotificationResponse) =>
  notificationParts(i18n.t, n)
    .map((part) => part.text)
    .join('');

test('each kind reads as a pt-BR sentence naming who did it and the task', () => {
  expect(sentence(notification('assigned'))).toBe('Rafael atribuiu você a #64004');
  expect(sentence(notification('comment'))).toBe('Rafael comentou em #64004');
  expect(sentence(notification('mention'))).toBe('Rafael mencionou você em #64004');
  expect(sentence(notification('follower_added'))).toBe(
    'Rafael adicionou você como seguidor de #64004',
  );
  expect(sentence(notification('urgent'))).toBe('Rafael marcou #64004 como urgente');
  expect(sentence(notification('shared'))).toBe('Rafael compartilhou #64004 com você');
  expect(sentence(notification('followup_pending', null))).toBe(
    'Entregue: crie a próxima tarefa de #64004',
  );
});

test('the person and the task number are the bold parts', () => {
  const bold = notificationParts(i18n.t, notification('comment'))
    .filter((part) => part.strong)
    .map((part) => part.text);
  expect(bold).toEqual(['Rafael', '#64004']);
});

test('work done by no person still reads well', () => {
  expect(sentence(notification('assigned', null))).toBe('Alguém atribuiu você a #64004');
});

test('an automation notification names the person’s own rule, in bold', () => {
  const acted = notification('automation', null, { id: 'r1', name: 'Responder quem me chama' });
  expect(sentence(acted)).toBe('Sua automação Responder quem me chama agiu em #64004');
  expect(
    notificationParts(i18n.t, acted)
      .filter((part) => part.strong)
      .map((part) => part.text),
  ).toEqual(['Responder quem me chama', '#64004']);
});

test('an automation deleted since it acted still reads well', () => {
  const acted = notification('automation', null, { id: 'r1', name: null });
  expect(sentence(acted)).toBe('Uma automação sua, já apagada, agiu em #64004');
});

test('a board rule’s notifications name the rule and the task', () => {
  const rule = { id: 'r1', name: 'Especificação pronta → Sprint' };
  expect(sentence(notification('board_automation_created', null, rule))).toBe(
    'A automação do quadro Especificação pronta → Sprint criou #64004',
  );
  expect(sentence(notification('board_automation_missing_estimate', null, rule))).toBe(
    'Falta estimativa do Planejamento: Especificação pronta → Sprint em #64004',
  );
  expect(sentence(notification('board_automation_not_created', null, rule))).toBe(
    'A automação do quadro Especificação pronta → Sprint não criou a tarefa de #64004',
  );
});

test('a board rule deleted since it ran still reads well', () => {
  const gone = notification('board_automation_not_created', null, { id: 'r1', name: null });
  expect(sentence(gone)).toBe('Uma automação do quadro, já apagada, não criou a tarefa de #64004');
});

test('a share’s note shows under its sentence, in quotes; other kinds have none', () => {
  const shared = { ...notification('shared'), note: 'Dá uma olhada' };
  expect(notificationNote(shared)).toBe('“Dá uma olhada”');
  expect(notificationNote(notification('shared'))).toBeNull();
  expect(notificationNote(notification('comment'))).toBeNull();
});
