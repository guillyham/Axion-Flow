import { describe, expect, test } from 'vitest';
import {
  formatHoursInput,
  completeHoursInput,
  maskHoursInput,
  parseHoursInput,
  splitHoursInput,
} from './hoursInput.js';

describe('maskHoursInput', () => {
  test('puts the colon before the last two digits once there are three', () => {
    expect(maskHoursInput('0830')).toBe('08:30');
    expect(maskHoursInput('830')).toBe('8:30');
    expect(maskHoursInput('12345')).toBe('123:45');
  });

  test('leaves one or two digits alone while they are being typed', () => {
    expect(maskHoursInput('')).toBe('');
    expect(maskHoursInput('8')).toBe('8');
    expect(maskHoursInput('20')).toBe('20');
  });

  test('drops anything that is not a digit, so pasted times come out the same', () => {
    expect(maskHoursInput('08:30')).toBe('08:30');
    expect(maskHoursInput('8h30')).toBe('8:30');
    expect(maskHoursInput(' 1 : 45 ')).toBe('1:45');
    expect(maskHoursInput('abc')).toBe('');
  });

  test('re-masks its own output while typing goes on (08:3 + 0)', () => {
    expect(maskHoursInput('08:30')).toBe('08:30');
    expect(maskHoursInput('0:830')).toBe('08:30');
  });

  test('keeps at most five digits (999:59)', () => {
    expect(maskHoursInput('9995999')).toBe('999:59');
  });
});

describe('completeHoursInput', () => {
  test('reads one or two digits as whole hours when the box is left', () => {
    expect(completeHoursInput('8')).toBe('8:00');
    expect(completeHoursInput('20')).toBe('20:00');
  });

  test('leaves an empty box and a full time as they are', () => {
    expect(completeHoursInput('')).toBe('');
    expect(completeHoursInput('8:30')).toBe('8:30');
  });
});

describe('parseHoursInput', () => {
  test('reads hours:minutes in minutes', () => {
    expect(parseHoursInput('08:30')).toBe(510);
    expect(parseHoursInput('0:45')).toBe(45);
    expect(parseHoursInput('123:45')).toBe(7425);
  });

  test('reads what the box shows mid-typing the same way the mask writes it', () => {
    expect(parseHoursInput('830')).toBe(510);
    expect(parseHoursInput('0830')).toBe(510);
    expect(parseHoursInput('8h30')).toBe(510);
  });

  test('reads one or two digits as whole hours', () => {
    expect(parseHoursInput('8')).toBe(480);
    expect(parseHoursInput('20')).toBe(1200);
  });

  test('an empty box is no time', () => {
    expect(parseHoursInput('')).toBeNull();
    expect(parseHoursInput('  ')).toBeNull();
  });

  test('zero, minutes past 59 and more than five digits are not a time', () => {
    expect(parseHoursInput('0:00')).toBe('invalid');
    expect(parseHoursInput('1:75')).toBe('invalid');
    expect(parseHoursInput('1000:00')).toBe('invalid');
  });
});

describe('splitHoursInput', () => {
  test('gives the hours and minutes boxes of Ajustar tempo their parts', () => {
    expect(splitHoursInput('08:30')).toEqual({ hours: '08', minutes: '30' });
    expect(splitHoursInput('830')).toEqual({ hours: '8', minutes: '30' });
  });

  test('one or two digits are only hours', () => {
    expect(splitHoursInput('8')).toEqual({ hours: '8', minutes: '' });
    expect(splitHoursInput('')).toEqual({ hours: '', minutes: '' });
  });
});

describe('formatHoursInput', () => {
  test('writes minutes as HH:MM, the format every time box starts from (00:00)', () => {
    expect(formatHoursInput(30)).toBe('00:30');
    expect(formatHoursInput(90)).toBe('01:30');
    expect(formatHoursInput(600)).toBe('10:00');
    expect(formatHoursInput(125 * 60 + 5)).toBe('125:05');
  });
});
