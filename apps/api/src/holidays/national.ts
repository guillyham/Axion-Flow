// Fixed national dates plus explicitly optional religious dates; Easter uses Gregorian arithmetic.
import type { HolidayCandidate } from '@rr/shared';

const FIXED = [
  ['01-01', 'Confraternização Universal'],
  ['04-21', 'Tiradentes'],
  ['05-01', 'Dia do Trabalho'],
  ['09-07', 'Independência do Brasil'],
  ['10-12', 'Nossa Senhora Aparecida'],
  ['11-02', 'Finados'],
  ['11-15', 'Proclamação da República'],
  ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
  ['12-25', 'Natal'],
] as const;

function easter(year: number) {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100;
  const d = Math.floor(b / 4),
    e = b % 4,
    f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return new Date(Date.UTC(year, month - 1, ((h + l - 7 * m + 114) % 31) + 1));
}

export function nationalHolidays(year: number): HolidayCandidate[] {
  const items: HolidayCandidate[] = FIXED.filter(([day]) => day !== '11-20' || year >= 2024).map(
    ([day, name]) => ({ name, holidayOn: `${year}-${day}`, kind: 'national' }),
  );
  const sunday = easter(year);
  for (const [offset, name] of [
    [-48, 'Carnaval (segunda-feira)'],
    [-47, 'Carnaval (terça-feira)'],
    [-2, 'Sexta-feira Santa'],
    [60, 'Corpus Christi'],
  ] as const) {
    const date = new Date(sunday);
    date.setUTCDate(date.getUTCDate() + offset);
    items.push({ name, holidayOn: date.toISOString().slice(0, 10), kind: 'optional' });
  }
  return items;
}
