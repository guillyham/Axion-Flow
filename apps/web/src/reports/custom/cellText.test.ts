// How custom report cells read on screen.
import { expect, test } from 'vitest';
import i18n from '../../i18n/index.js';
import { cellText } from './cellText.js';

const t = i18n.t.bind(i18n);

test('numbers keep every digit and read with a decimal comma, no thousands dots', () => {
  expect(cellText(1234, 'number', t)).toBe('1234');
  expect(cellText('9007199254740993', 'number', t)).toBe('9007199254740993');
  expect(cellText('2.50', 'number', t)).toBe('2,50');
});

test('dates and local times read as dd/mm/aaaa', () => {
  expect(cellText('2026-12-04', 'date', t)).toBe('04/12/2026');
  expect(cellText('2026-12-04 10:30:00.123', 'timestamp', t)).toBe('04/12/2026 10:30:00');
});

test('booleans read as Sim and Não, and nothing as a dash', () => {
  expect(cellText(true, 'boolean', t)).toBe('Sim');
  expect(cellText(false, 'boolean', t)).toBe('Não');
  expect(cellText(null, 'text', t)).toBe('—');
});

test('text stays as written', () => {
  expect(cellText('=SOMA(A1)', 'text', t)).toBe('=SOMA(A1)');
});
