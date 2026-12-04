// Public providers are called only by our server, with bounded bodies, timeouts and small TTL caches.
import {
  AppError,
  type HolidayCandidate,
  type HolidayLookupQuery,
  type HolidayLookupResponse,
} from '@rr/shared';
import { z } from 'zod';
import { nationalHolidays } from './national.js';

const municipalities = z
  .array(z.object({ id: z.number().int(), nome: z.string().min(1).max(200) }))
  .max(1000);
const providerRows = z
  .array(z.object({ date: z.iso.date(), name: z.string().min(1).max(200), type: z.string() }))
  .max(300);
const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
const unavailable = () => new AppError('validation', 503, undefined, 'Holiday lookup unavailable');
const TTL = 6 * 60 * 60 * 1000;

function cached<T>(limit: number) {
  const values = new Map<string, { expires: number; value: Promise<T> }>();
  return (key: string, read: () => Promise<T>) => {
    const saved = values.get(key);
    if (saved && saved.expires > Date.now()) return saved.value;
    const value = read().catch((error) => {
      values.delete(key);
      throw error;
    });
    values.delete(key);
    if (values.size >= limit) values.delete(values.keys().next().value!);
    values.set(key, { value, expires: Date.now() + TTL });
    return value;
  };
}

export function createHolidayLookup(fetcher: typeof fetch = fetch) {
  const citiesCache = cached<z.infer<typeof municipalities>>(27);
  const holidayCache = cached<HolidayLookupResponse>(64);
  async function json(url: URL | string): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetcher(url, { signal: controller.signal, redirect: 'error' });
      if (!response.ok || !response.body) throw unavailable();
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 1_000_000) {
            controller.abort();
            throw unavailable();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(timeout);
    }
  }
  const cities = (state: string) =>
    citiesCache(state, async () => {
      try {
        return municipalities.parse(
          await json(
            `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${state}/municipios?orderBy=nome`,
          ),
        );
      } catch {
        throw unavailable();
      }
    });
  return {
    async locations(state: string, search: string) {
      return (await cities(state))
        .filter((city) => normalize(city.nome).includes(normalize(search)))
        .slice(0, 15)
        .map((city) => ({ id: String(city.id), name: city.nome }));
    },
    async holidays(query: HolidayLookupQuery): Promise<HolidayLookupResponse> {
      return holidayCache(JSON.stringify(query), async () => {
        const items = nationalHolidays(query.year);
        if (!query.state)
          return {
            items: items.sort((a, b) => a.holidayOn.localeCompare(b.holidayOn)),
            municipalFound: false,
            sourceUrl: 'https://www.planalto.gov.br/ccivil_03/leis/l0662.htm',
          };
        const url = new URL('https://feriados.niceatc.api.br/');
        url.searchParams.set('estado', query.state);
        url.searchParams.set('ano', String(query.year));
        if (query.cityId) {
          const city = (await cities(query.state)).find((city) => String(city.id) === query.cityId);
          if (!city) throw new AppError('validation', 400, undefined, 'City not found in state');
          url.searchParams.set('cidade', city.nome);
        }
        let rows: z.infer<typeof providerRows>;
        try {
          rows = providerRows.parse(await json(url));
        } catch {
          throw unavailable();
        }
        if (rows.some((row) => !row.date.startsWith(`${query.year}-`))) throw unavailable();
        const byDate = new Map(items.map((item) => [item.holidayOn, item]));
        let municipalFound = false;
        for (const row of rows) {
          let kind: HolidayCandidate['kind'];
          if (row.type === 'Feriado Municipal' && query.cityId) {
            kind = 'municipal';
            municipalFound = true;
          } else if (row.type === 'Feriado Estadual') kind = 'state';
          else if (row.type === 'Ponto Facultativo') kind = 'optional';
          // National dates are our curated list; the provider also calls religious/optional days national.
          else continue;
          const existing = byDate.get(row.date);
          if (!existing || (existing.kind === 'optional' && kind !== 'optional'))
            byDate.set(row.date, { name: row.name, holidayOn: row.date, kind });
        }
        return {
          items: [...byDate.values()].sort((a, b) => a.holidayOn.localeCompare(b.holidayOn)),
          municipalFound,
          sourceUrl: url.toString(),
        };
      });
    },
  };
}
