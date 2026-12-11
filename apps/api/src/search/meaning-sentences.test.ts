// The local model's sense of meaning lifts the quote that best answers the question, by at most
// one point, so the question's words still decide first.
import { expect, test } from 'vitest';
import { chooseSentences, scoreSentences } from './answer-sentences.js';
import { withMeaningBonus } from './meaning-sentences.js';

const source = {
  taskNumber: 7,
  text: 'A nota rejeitada aparece no portal. A nota foi rejeitada porque o município mudou o código.',
  comment: null,
};
const words = ['nota', 'rejeitada'];

test('between sentences naming as many words, the one closest in meaning is quoted first', async () => {
  const scored = scoreSentences([source], words);
  const closeness = async (sentences: string[]) =>
    sentences.map((sentence) => (sentence.includes('município') ? 0.9 : 0.6));
  const [first] = chooseSentences(await withMeaningBonus(scored, closeness));
  expect(first!.text).toContain('município');
});

test('meaning never beats a sentence naming more of the question words by over a point', async () => {
  const scored = scoreSentences([source], ['nota', 'rejeitada', 'portal']);
  const closeness = async (sentences: string[]) =>
    sentences.map((sentence) => (sentence.includes('município') ? 0.9 : 0.1));
  const [first] = chooseSentences(await withMeaningBonus(scored, closeness));
  expect(first!.text).toContain('portal');
});

test('without a model, or when it fails, the word scores stand', async () => {
  const scored = scoreSentences([source], words);
  expect(await withMeaningBonus(scored, undefined)).toEqual(scored);
  const failing = async () => {
    throw new Error('model unavailable');
  };
  expect(await withMeaningBonus(scored, failing)).toEqual(scored);
});

test('only sentences the lift could still bring into the answer reach the model', async () => {
  const asked: string[] = [];
  const closeness = async (sentences: string[]) => {
    asked.push(...sentences);
    return sentences.map((_, index) => index);
  };
  const sentence = (text: string, score: number, taskNumber: number) => ({
    text,
    highlights: [],
    taskNumber,
    commentAuthorName: null,
    score,
    order: taskNumber * 1000,
  });
  await withMeaningBonus(
    [
      sentence('a', 4, 1),
      sentence('b', 4, 2),
      sentence('c', 3, 3),
      sentence('um ponto a menos: ainda pode subir', 2, 4),
      sentence('dois pontos a menos: nunca entra', 1, 5),
    ],
    closeness,
  );
  expect(asked).toEqual(['a', 'b', 'c', 'um ponto a menos: ainda pode subir']);
});
