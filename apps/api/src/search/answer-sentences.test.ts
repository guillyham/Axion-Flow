// The answer is sentences quoted from the tasks themselves, each citing its task: no model writes it.
import { expect, test } from 'vitest';
import { answerSentences } from './answer-sentences.js';
import { readableExcerpt } from './readable-excerpt.js';

const batch = {
  taskNumber: 3,
  text: 'O envio em lote passa a respeitar o limite de notas por lote da prefeitura. Antes ele enviava tudo de uma vez.',
  comment: null,
};
const rejection = {
  taskNumber: 2,
  text: 'A prefeitura rejeitava a nota de serviço por causa do código do município. Exemplo de resposta: { "code": "ERR042", "message": "Requisição inválida" }',
  comment: { authorName: 'Ana' },
};

test('the answer quotes the sentences that name the question words, citing their tasks', () => {
  const sentences = answerSentences([rejection, batch], ['limite', 'lote']);
  expect(sentences[0]).toMatchObject({
    text: 'O envio em lote passa a respeitar o limite de notas por lote da prefeitura.',
    taskNumber: 3,
    commentAuthorName: null,
  });
  expect(sentences.map((sentence) => sentence.taskNumber)).not.toContain(2);
});

test('a sentence from a comment says whose comment it is', () => {
  const [sentence] = answerSentences([rejection], ['rejeitava', 'municipio']);
  expect(sentence).toMatchObject({ taskNumber: 2, commentAuthorName: 'Ana' });
  expect(sentence!.highlights.length).toBeGreaterThan(0);
});

test('pasted code, fragments and sentences naming too few words are never quoted', () => {
  expect(answerSentences([rejection], ['message', 'code'])).toEqual([]);
  expect(answerSentences([{ ...batch, text: 'Lote.' }], ['lote'])).toEqual([]);
  expect(answerSentences([batch], ['lote', 'boleto', 'pix'])).toEqual([]);
});

test('at most three sentences, at most two from one task, most words first', () => {
  const many = {
    taskNumber: 9,
    text: 'O lote um foi enviado. O lote dois foi enviado. O lote três foi enviado.',
    comment: null,
  };
  const sentences = answerSentences([many, batch], ['lote']);
  expect(sentences).toHaveLength(3);
  expect(sentences.filter((sentence) => sentence.taskNumber === 9)).toHaveLength(2);
});

test('column lists such as "int(3)" and "enum(\'N\',\'S\')" count as code, not prose', () => {
  const excerpt = readableExcerpt(
    "Nova tabela que vai guardar as dashboards de cada equipe. - Id - int(3) - Visivel - enum('N','S')",
    ['dashboards'],
  );
  expect(excerpt.text).not.toContain('int(3)');
  expect(excerpt.text).not.toContain('enum(');
});

test('a "why" question quotes the sentence giving a reason; a "when" one, the dated sentence', () => {
  const source = {
    taskNumber: 4,
    text: 'A nota rejeitada aparece no portal da prefeitura. A nota era rejeitada porque o código do município estava errado. Em 12/03/2025 a nota rejeitada passou a ser reenviada.',
    comment: null,
  };
  const words = ['nota', 'rejeitada'];
  const [why] = answerSentences([source], words, undefined, 'why');
  expect(why!.text).toContain('porque o código do município');
  const [when] = answerSentences([source], words, undefined, 'when');
  expect(when!.text).toContain('12/03/2025');
  const [plain] = answerSentences([source], words);
  expect(plain!.text).toContain('aparece no portal');
});
