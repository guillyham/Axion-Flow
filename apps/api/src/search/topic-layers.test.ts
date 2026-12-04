// A conversation's narrowed topic is written as text and read back the same way.
import { expect, test } from 'vitest';
import { joinTopicLayers, splitTopicLayers, TOPIC_LAYERS_MAX } from './topic-layers.js';

test('layers join with ">" and split back into the same layers', () => {
  const text = joinTopicLayers([['nfse'], ['cancelamento', 'prefeitura']]);
  expect(text).toBe('nfse > cancelamento prefeitura');
  expect(splitTopicLayers(text)).toEqual(['nfse', 'cancelamento prefeitura']);
});

test('a topic without a separator is one layer, and empty layers are dropped', () => {
  expect(splitTopicLayers('nfse')).toEqual(['nfse']);
  expect(splitTopicLayers(' > nfse >  > lote ')).toEqual(['nfse', 'lote']);
  expect(joinTopicLayers([[], ['nfse']])).toBe('nfse');
});

test('only the newest layers are kept, so a long conversation keeps a bounded topic', () => {
  const layers = ['um', 'dois', 'tres', 'quatro'].map((word) => [word]);
  expect(splitTopicLayers(joinTopicLayers(layers))).toHaveLength(TOPIC_LAYERS_MAX);
  expect(splitTopicLayers('um > dois > tres > quatro')).toEqual(['dois', 'tres', 'quatro']);
});
