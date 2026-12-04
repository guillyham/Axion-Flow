// Provider boundaries: real municipality names, safe classifications, bounded cached requests.
import { expect, test, vi } from 'vitest';
import { createHolidayLookup } from './lookup.js';

test('city search ignores accents and repeated searches reuse the official state list', async () => {
  const fetcher = vi.fn(async () =>
    Response.json([
      { id: 3550308, nome: 'São Paulo' },
      { id: 3509502, nome: 'Campinas' },
    ]),
  );
  const lookup = createHolidayLookup(fetcher);
  expect(await lookup.locations('SP', 'sao')).toEqual([{ id: '3550308', name: 'São Paulo' }]);
  expect(await lookup.locations('SP', 'camp')).toEqual([{ id: '3509502', name: 'Campinas' }]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('lookup uses the IBGE city name, keeps municipal days and never imports commemorations', async () => {
  const fetcher = vi.fn(async (url: string | URL | Request) =>
    String(url).includes('ibge')
      ? Response.json([{ id: 3550308, nome: 'São Paulo' }])
      : Response.json([
          { date: '2026-01-25', name: 'Aniversário da Cidade', type: 'Feriado Municipal' },
          { date: '2026-07-09', name: 'Revolução Constitucionalista', type: 'Feriado Estadual' },
          { date: '2026-02-17', name: 'Carnaval', type: 'Ponto Facultativo' },
          { date: '2026-04-01', name: 'Dia da Mentira', type: 'Data Comemorativa' },
          { date: '2026-06-04', name: 'Corpus Christi', type: 'Ponto Facultativo' },
          { date: '2026-06-04', name: 'Corpus Christi', type: 'Feriado Municipal' },
          { date: '2026-04-03', name: 'Sexta-feira Santa', type: 'Feriado Nacional' },
        ]),
  );
  const lookup = createHolidayLookup(fetcher);
  const result = await lookup.holidays({ year: 2026, state: 'SP', cityId: '3550308' });
  expect(result.municipalFound).toBe(true);
  expect(result.items.find((x) => x.holidayOn === '2026-01-25')?.kind).toBe('municipal');
  expect(result.items.filter((x) => x.holidayOn === '2026-06-04')).toHaveLength(1);
  expect(result.items.find((x) => x.holidayOn === '2026-06-04')?.kind).toBe('municipal');
  expect(result.items.find((x) => x.holidayOn === '2026-04-03')?.kind).toBe('optional');
  expect(result.items.some((x) => x.holidayOn === '2026-04-01')).toBe(false);
  expect(String(fetcher.mock.calls[1]?.[0])).toContain('cidade=S%C3%A3o+Paulo');
});

test('national dates work offline, while missing municipal coverage is explicit', async () => {
  const lookup = createHolidayLookup(vi.fn(async () => Response.json([])));
  const national = await lookup.holidays({ year: 2026 });
  expect(national.items.filter((x) => x.kind === 'national')).toHaveLength(9);
  expect(national.items.find((x) => x.name === 'Sexta-feira Santa')?.holidayOn).toBe('2026-04-03');
  expect(
    (await lookup.holidays({ year: 2027 })).items.find((x) => x.name === 'Sexta-feira Santa')
      ?.holidayOn,
  ).toBe('2027-03-26');
  expect((await lookup.holidays({ year: 2026, state: 'SP' })).municipalFound).toBe(false);
});

test('malformed provider dates, wrong-year data and failures are rejected and not cached', async () => {
  const fetcher = vi.fn(async () =>
    Response.json([{ date: '2026-02-30', name: 'Bad', type: 'Feriado Municipal' }]),
  );
  const lookup = createHolidayLookup(fetcher);
  await expect(lookup.holidays({ year: 2026, state: 'SP' })).rejects.toThrow();
  await expect(lookup.holidays({ year: 2026, state: 'SP' })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockImplementation(async () =>
    Response.json([{ date: '2025-01-25', name: 'Stale', type: 'Feriado Municipal' }]),
  );
  await expect(lookup.holidays({ year: 2026, state: 'SP' })).rejects.toThrow();
});

test('a city outside the selected state is rejected before calling the holiday service', async () => {
  const fetcher = vi.fn(async () => Response.json([{ id: 3550308, nome: 'São Paulo' }]));
  const lookup = createHolidayLookup(fetcher);
  await expect(lookup.holidays({ year: 2026, state: 'SP', cityId: '2304400' })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('upstream HTTP errors, malformed city payloads and oversized responses fail safely', async () => {
  for (const response of [
    new Response('offline', { status: 503 }),
    Response.json({ invalid: [] }),
    new Response('x'.repeat(1_000_001)),
  ]) {
    const lookup = createHolidayLookup(vi.fn(async () => response));
    await expect(lookup.locations('SP', 'sao')).rejects.toMatchObject({ status: 503 });
  }
});
