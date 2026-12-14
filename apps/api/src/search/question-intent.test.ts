// How a Portuguese question becomes a topic, a list-or-single answer and an order, without a model.
import { expect, test } from 'vitest';
import { understandQuestion, hyphenVariants } from './question-intent.js';

test('conversational and list words never become topic words', () => {
  const question = understandQuestion('quais foram as melhorias de nfse recente?');
  expect(question.terms.words).toEqual(['nfse']);
});

test('a question that names nothing new is a follow-up that keeps the earlier topic', () => {
  const question = understandQuestion('teve somente essa?', 'nfse');
  expect(question.terms.words).toEqual(['nfse']);
  expect(question.isTopicCarried).toBe(true);
  expect(question.kind).toBe('list');
});

test('a follow-up with words of its own starts a new topic', () => {
  const question = understandQuestion('e a integração com a API de cadastro?', 'nfse');
  expect(question.terms.words).toEqual(['integracao', 'api', 'cadastro']);
  expect(question.isTopicCarried).toBe(false);
});

test('a follow-up can carry a task number as its topic', () => {
  const question = understandQuestion('quem trabalhou nela?', '#64189');
  expect(question.terms.taskNumber).toBe(64189);
  expect(question.isTopicCarried).toBe(true);
});

test('the first question of a conversation with no topic stays empty', () => {
  expect(understandQuestion('teve somente essa?').terms.words).toEqual([]);
});

test('"which" and plural questions ask for a list; "when" and "who" ask about one task', () => {
  expect(understandQuestion('quais foram as melhorias de nfse?').kind).toBe('list');
  expect(understandQuestion('tem outras tarefas de nfse?').kind).toBe('list');
  expect(understandQuestion('quando foi implementado o login por SSO?').kind).toBe('single');
  expect(understandQuestion('quem trabalhou na #64189?').kind).toBe('single');
});

test('recency words sort the answer newest first instead of matching text', () => {
  const question = understandQuestion('últimas mudanças no envio em lote');
  expect(question.order).toBe('recent');
  expect(question.terms.words).toEqual(['envio', 'lote']);
  expect(understandQuestion('envio em lote').order).toBe('relevance');
});

test('the topic says which words were used, so a follow-up can send it back', () => {
  expect(understandQuestion('quais as melhorias de nfse?').topic).toBe('nfse');
  expect(understandQuestion('mostre a #64189').topic).toBe('#64189');
});

test('short fiscal acronyms are also searched with the hyphen people write in them, and without it', () => {
  expect(hyphenVariants('nfse')).toEqual(['nfs-e']);
  expect(hyphenVariants('cte')).toEqual(['ct-e']);
  expect(hyphenVariants('email')).toEqual(['e-mail']);
  expect(hyphenVariants('login')).toEqual([]);
  expect(hyphenVariants('nfs-e')).toEqual(['nfse']);
});

test('a question says what it asks for: when, why, how, or which tasks', () => {
  expect(understandQuestion('quando foi implementado o SSO?').asks).toBe('when');
  expect(understandQuestion('por que a nota era rejeitada?').asks).toBe('why');
  expect(understandQuestion('Porque a NFS-e falhava?').asks).toBe('why');
  expect(understandQuestion('qual o motivo da rejeição da nota?').asks).toBe('why');
  expect(understandQuestion('como funciona o envio em lote?').asks).toBe('how');
  expect(understandQuestion('quais melhorias de nfse?').asks).toBe('what');
});

test('a question asks for tasks, for hours, or for who worked most', () => {
  expect(understandQuestion('quantas horas o tavares trabalhou?').measure).toBe('hours');
  expect(understandQuestion('quanto tempo gastamos com nfse?').measure).toBe('hours');
  expect(understandQuestion('quem mais trabalhou em nfse?').measure).toBe('people');
  expect(understandQuestion('quem trabalhou no login sso?').measure).toBe('people');
  expect(understandQuestion('quem entregou o login sso?').measure).toBe('tasks');
  expect(understandQuestion('quais melhorias de nfse?').measure).toBe('tasks');
  expect(understandQuestion('quantas horas em nfse?').terms.words).toEqual(['nfse']);
});
