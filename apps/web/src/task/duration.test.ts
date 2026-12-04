import { describe, expect, it } from 'vitest';
import { formatDuration, parseDuration } from './duration.js';

describe('formatDuration', () => {
  it('writes whole hours as hours', () => {
    expect(formatDuration(480)).toBe('8h');
  });

  it('writes hours and minutes together', () => {
    expect(formatDuration(90)).toBe('1h30');
    expect(formatDuration(65)).toBe('1h05');
  });

  it('writes less than an hour in minutes', () => {
    expect(formatDuration(45)).toBe('45min');
  });
});

describe('parseDuration', () => {
  it('reads what formatDuration writes', () => {
    expect(parseDuration('8h')).toBe(480);
    expect(parseDuration('1h30')).toBe(90);
    expect(parseDuration('1h05')).toBe(65);
    expect(parseDuration('45min')).toBe(45);
  });

  it('takes a bare number as hours, and spaces, capitals and "m" as typed', () => {
    expect(parseDuration('2')).toBe(120);
    expect(parseDuration(' 1H 30M ')).toBe(90);
    expect(parseDuration('30m')).toBe(30);
  });

  it('reads an empty field as no limit', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('   ')).toBeNull();
  });

  it('refuses anything else, and zero', () => {
    expect(parseDuration('duas horas')).toBe('invalid');
    expect(parseDuration('1h75')).toBe('invalid');
    expect(parseDuration('0h')).toBe('invalid');
  });
});
