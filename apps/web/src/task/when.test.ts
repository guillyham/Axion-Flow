import { describe, expect, it } from 'vitest';
import { dayAndTime, savedAgo } from './when.js';

const now = new Date(2026, 10, 28, 11, 30);
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

describe('dayAndTime', () => {
  it('says "hoje" and "ontem" for the last two days, as Registro and Comentários show', () => {
    expect(dayAndTime(at(2026, 10, 28, 11, 5), now)).toEqual({ day: 'today', time: '11:05' });
    expect(dayAndTime(at(2026, 10, 27, 18, 40), now)).toEqual({ day: 'yesterday', time: '18:40' });
  });

  it('gives day/month for anything older', () => {
    expect(dayAndTime(at(2026, 10, 25, 9, 2), now)).toEqual({ day: '25/11', time: '09:02' });
  });

  it('adds the year when it is not this year', () => {
    expect(dayAndTime(at(2025, 11, 31, 23, 0), now)).toEqual({
      day: '31/12/2025',
      time: '23:00',
    });
  });
});

describe('savedAgo', () => {
  it('counts seconds, minutes and hours ago, in pt-BR', () => {
    expect(savedAgo(at(2026, 10, 28, 11, 29), new Date(2026, 10, 28, 11, 29, 3))).toBe(
      'há 3 segundos',
    );
    expect(savedAgo(at(2026, 10, 28, 11, 10), now)).toBe('há 20 minutos');
    expect(savedAgo(at(2026, 10, 28, 8, 30), now)).toBe('há 3 horas');
  });

  it('says "agora" for under a second, also when clocks disagree a little', () => {
    expect(savedAgo(now.toISOString(), now)).toBe('agora');
    expect(savedAgo(new Date(now.getTime() + 2000).toISOString(), now)).toBe('agora');
  });

  it('counts days after a day', () => {
    expect(savedAgo(at(2026, 10, 25, 11, 30), now)).toBe('há 3 dias');
  });
});
