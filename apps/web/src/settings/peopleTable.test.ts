// The Usuários table's Férias column and its sorting (owner, 2026-12-09).
import type { UserResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import { sortPeople, timeOffStatus, type PersonFacts } from './peopleTable.js';

const period = (startsOn: string, endsOn: string) => ({ startsOn, endsOn });

describe('timeOffStatus: away today, the next period, or none', () => {
  test('a period that holds today means away until its last day', () => {
    const periods = [period('2026-12-20', '2027-01-03'), period('2026-12-07', '2026-12-11')];

    expect(timeOffStatus(periods, '2026-12-09')).toEqual({ kind: 'away', endsOn: '2026-12-11' });
  });

  test('its first and last days count as away', () => {
    expect(timeOffStatus([period('2026-12-09', '2026-12-09')], '2026-12-09')).toEqual({
      kind: 'away',
      endsOn: '2026-12-09',
    });
  });

  test('two periods that both hold today: away until the later end', () => {
    const periods = [period('2026-12-01', '2026-12-10'), period('2026-12-08', '2026-12-15')];

    expect(timeOffStatus(periods, '2026-12-09')).toEqual({ kind: 'away', endsOn: '2026-12-15' });
  });

  test('otherwise the soonest period still to come', () => {
    const periods = [
      period('2027-02-01', '2027-02-05'),
      period('2026-12-20', '2027-01-03'),
      period('2026-11-01', '2026-11-05'),
    ];

    expect(timeOffStatus(periods, '2026-12-09')).toEqual({
      kind: 'coming',
      startsOn: '2026-12-20',
    });
  });

  test('only past periods, or none at all: none', () => {
    expect(timeOffStatus([period('2026-11-01', '2026-11-05')], '2026-12-09')).toEqual({
      kind: 'none',
    });
    expect(timeOffStatus([], '2026-12-09')).toEqual({ kind: 'none' });
  });
});

describe('sortPeople: by any column, either way, unknown values last', () => {
  const person = (id: string, name: string, email: string | null) =>
    ({ id, name, email }) as UserResponse;
  const ana = person('1', 'Ana Prado', 'ana@example.com');
  const bruno = person('2', 'Bruno Lima', null);
  const carla = person('3', 'Carla Dias', 'carla@example.com');
  const facts: Record<string, PersonFacts> = {
    '1': { profileName: 'Membro', weekMinutes: 40 * 60, timeOff: { kind: 'none' } },
    '2': {
      profileName: 'Administrador',
      weekMinutes: 30 * 60,
      timeOff: { kind: 'coming', startsOn: '2026-12-20' },
    },
    '3': { weekMinutes: 44 * 60, timeOff: { kind: 'away', endsOn: '2026-12-11' } },
  };
  const names = (people: readonly UserResponse[]) => people.map((one) => one.name);
  const sorted = (sort: Parameters<typeof sortPeople>[1]) =>
    names(sortPeople([carla, ana, bruno], sort, (id) => facts[id]!));

  test('Pessoa sorts by name', () => {
    expect(sorted({ sort: 'person', direction: 'asc' })).toEqual([
      'Ana Prado',
      'Bruno Lima',
      'Carla Dias',
    ]);
    expect(sorted({ sort: 'person', direction: 'desc' })).toEqual([
      'Carla Dias',
      'Bruno Lima',
      'Ana Prado',
    ]);
  });

  test('someone without an email stays last whichever way E-mail is sorted', () => {
    expect(sorted({ sort: 'email', direction: 'asc' })).toEqual([
      'Ana Prado',
      'Carla Dias',
      'Bruno Lima',
    ]);
    expect(sorted({ sort: 'email', direction: 'desc' })).toEqual([
      'Carla Dias',
      'Ana Prado',
      'Bruno Lima',
    ]);
  });

  test('Perfil sorts by the profile name; none shown stays last', () => {
    expect(sorted({ sort: 'profile', direction: 'asc' })).toEqual([
      'Bruno Lima',
      'Ana Prado',
      'Carla Dias',
    ]);
  });

  test('Jornada sorts by the hours of the week', () => {
    expect(sorted({ sort: 'schedule', direction: 'desc' })).toEqual([
      'Carla Dias',
      'Ana Prado',
      'Bruno Lima',
    ]);
  });

  test('Férias puts who is away first, then who goes next, then the rest', () => {
    expect(sorted({ sort: 'timeOff', direction: 'asc' })).toEqual([
      'Carla Dias',
      'Bruno Lima',
      'Ana Prado',
    ]);
  });

  test('a week not loaded yet goes last, then by name', () => {
    const loading = (id: string) => (id === '3' ? {} : facts[id]!);

    expect(
      names(sortPeople([carla, ana, bruno], { sort: 'schedule', direction: 'asc' }, loading)),
    ).toEqual(['Bruno Lima', 'Ana Prado', 'Carla Dias']);
  });
});
