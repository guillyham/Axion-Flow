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
