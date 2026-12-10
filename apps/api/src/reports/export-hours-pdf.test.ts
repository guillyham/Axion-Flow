// The Horas por projeto PDF follows the layout of Runrun.it's report. Synthetic data only.
import type { HoursReport } from '@rr/shared';
import { expect, it } from 'vitest';
import { sampleHoursReport } from '../test/hours-report-sample.js';
import { pdfPageTexts } from '../test/pdf-text.js';
import { exportHoursPdf } from './export-hours-pdf.js';

const filterLabels = [
  'Todos os quadros',
  'Cliente: Alfa',
  'Todos os projetos',
  'Todas as equipes',
  'Todos os usuários',
  'Últimos 30 dias',
];

async function pagesOf(report: HoursReport) {
  return pdfPageTexts(await exportHoursPdf({ ...report, filterLabels }));
}

it('opens with the title, generation time, filters on one line, company and period', async () => {
  const [first] = await pagesOf(sampleHoursReport());
  expect(first!.slice(0, 6)).toEqual([
    'Horas por projeto',
    'Relatório gerado em Quinta, 10 de Dezembro de 2026, 09:31 hs',
    'Filtro aplicado',
    'Todos os quadros, Cliente: Alfa, Todos os projetos, Todas as equipes, Todos os usuários, Últimos 30 dias',
    'Empresa exemplo',
    'Período: De 11/11/2026 Até 10/12/2026',
  ]);
});

it('summarises by client, then lists each person with Horas Úteis, Férias and shares', async () => {
  const text = (await pagesOf(sampleHoursReport())).flat();
  const from = (start: string, count: number) =>
    text.slice(text.indexOf(start), text.indexOf(start) + count);
  expect(from('Resumo por Cliente', 12)).toEqual([
    'Resumo por Cliente',
    'Horas Registradas',
    '% Horas Registradas',
    'Total',
    '30h 00m 00s',
    '100,00%',
    'Beta',
    '20h 00m 00s',
    '66,67%',
    'Alfa',
    '10h 00m 00s',
    '33,33%',
  ]);
  expect(from('Ana Exemplo', 11)).toEqual([
    'Ana Exemplo',
    'Horas Úteis: 40h 00m 00s',
    'Horas Registradas',
    'Horas Registradas / Horas Úteis',
    'Total',
    '12h 00m 00s',
    '30,00%',
    'Beta',
    '10h 00m 00s',
    '25,00%',
    'Projeto três',
  ]);
  expect(text).toContain('Horas Úteis: 0h 00m 00s · Férias: 3 dias');
  expect(from('Bruno Exemplo', 7).slice(4)).toEqual(['Total', '18h 00m 00s', '—']);
});

it('numbers the pages "Página n/total" and keeps a person on one page', async () => {
  const report = sampleHoursReport();
  const many = Array.from({ length: 14 }, (_, index) => ({
    ...report.people[0]!,
    id: `person-${index}`,
    name: `Pessoa ${String(index).padStart(2, '0')}`,
  }));
  const pages = await pagesOf({ ...report, people: many });
  expect(pages.length).toBeGreaterThan(1);
  pages.forEach((page, index) => expect(page).toContain(`Página ${index + 1}/${pages.length}`));
  for (const page of pages) {
    const names = page.filter((text) => text.startsWith('Pessoa '));
    for (const name of names) {
      // The block's last line, its last project, is on the same page as the name.
      const after = page.slice(page.indexOf(name));
      expect(after).toContain('Projeto um');
    }
  }
});

it('says when there is no time in the period', async () => {
  const empty = { ...sampleHoursReport(), totalSeconds: 0, clients: [], people: [] };
  expect((await pagesOf(empty)).flat()).toContain('Nenhum registro no período.');
});
