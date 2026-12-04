// A filter's label is its column's name, in Portuguese when the screen knows the column.
import { expect, test } from 'vitest';
import '../../i18n/index.js';
import { columnLabel } from './columnLabel.js';

test('a known column reads in Portuguese', () => {
  expect(columnLabel('delivered_at')).toBe('Entregue em');
});

test('any other column reads as its words, first one capitalised', () => {
  expect(columnLabel('data_entrega')).toBe('Data entrega');
  expect(columnLabel('horas')).toBe('Horas');
});
