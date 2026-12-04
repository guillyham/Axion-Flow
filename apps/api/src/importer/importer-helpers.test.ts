// The small pieces of the Runrun.it import: HTML to text, and the position keys of imported rows.
import { positionBetween } from '@rr/shared';
import { htmlToText } from './html-text.js';
import { stagePositionKey, taskPositionKey } from './position-keys.js';

test('HTML becomes text with its paragraphs, breaks and list items on lines of their own', () => {
  const html =
    '<p>Primeiro&nbsp;passo</p><p>Linha 1<br>Linha 2</p><ul><li>um</li><li>dois &amp; três</li></ul><p>Fim &#233; aqui</p>';

  expect(htmlToText(html)).toBe(
    'Primeiro passo\nLinha 1\nLinha 2\n\n- um\n- dois & três\nFim é aqui',
  );
});

test('text without HTML stays as it is, and an empty description is empty', () => {
  expect(htmlToText('Só texto\ncom quebra')).toBe('Só texto\ncom quebra');
  expect(htmlToText('<p></p>')).toBe('');
});

test('task keys follow Runrun.it’s position and stay unique when two positions are equal', () => {
  const keys = [
    taskPositionKey(5, 64068),
    taskPositionKey(5, 64069),
    taskPositionKey(3096224743817216, 1),
    taskPositionKey(null, 2),
  ];

  const sorted = [...keys].sort();
  expect(sorted).toEqual([keys[3], keys[0], keys[1], keys[2]]);
  expect(new Set(keys).size).toBe(4);
});

test('imported keys are real position keys: a stage or task can be put after them', () => {
  for (const key of [stagePositionKey(0, 1125851), taskPositionKey(14636698788954112, 63967)]) {
    expect(positionBetween(key, null) > key).toBe(true);
    expect(positionBetween(null, key) < key).toBe(true);
  }
  // After the fixed Backlog (`a0`), the first key a board gets.
  expect(stagePositionKey(0, 1) > positionBetween(null, null)).toBe(true);
});
