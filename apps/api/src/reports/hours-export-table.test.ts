// What the Horas por projeto exports list, in the order and words of the Runrun.it report.
// Synthetic data only.
import { expect, it } from 'vitest';
import {
  clientSummary,
  generatedOnText,
  hoursShare,
  periodText,
  personBlocks,
  usefulHoursText,
} from './hours-export-table.js';
import { sampleHoursReport } from '../test/hours-report-sample.js';

const HOUR = 3600;

it('summarises by client: the total first, then clients with the most hours first', () => {
  const lines = clientSummary(sampleHoursReport());
  expect(lines.map((line) => [line.level, line.name, line.seconds / HOUR])).toEqual([
    ['total', 'Total', 30],
    ['client', 'Beta', 20],
    ['client', 'Alfa', 10],
  ]);
  expect(lines.map(hoursShare)).toEqual([1, 20 / 30, 10 / 30]);
});

it("lists each person's total, then each client with its projects, most hours first", () => {
  const [ana] = personBlocks(sampleHoursReport());
  expect(ana!.name).toBe('Ana Exemplo');
  expect(ana!.lines.map((line) => [line.level, line.name, line.seconds / HOUR])).toEqual([
    ['total', 'Total', 12],
    ['client', 'Beta', 10],
    ['project', 'Projeto três', 7],
    ['project', 'Projeto dois', 3],
    ['client', 'Alfa', 2],
    ['project', 'Projeto um', 2],
  ]);
  expect(hoursShare(ana!.lines[0]!)).toBe(12 / 40);
});

it('orders clients with the same hours by name, and people by name', () => {
  const blocks = personBlocks(sampleHoursReport());
  expect(blocks.map((block) => block.name)).toEqual(['Ana Exemplo', 'Bruno Exemplo']);
  expect(
    blocks[1]!.lines.filter((line) => line.level === 'client').map((line) => line.name),
  ).toEqual(['Beta', 'Alfa']);
});

it('has no share for a person without Horas Úteis, and names their Férias days', () => {
  const [ana, bruno] = personBlocks(sampleHoursReport());
  expect(hoursShare(bruno!.lines[0]!)).toBeNull();
  expect(usefulHoursText(ana!)).toBe('Horas Úteis: 40h 00m 00s');
  expect(usefulHoursText(bruno!)).toBe('Horas Úteis: 0h 00m 00s · Férias: 3 dias');
  expect(usefulHoursText({ ...bruno!, timeOffDays: 1 })).toBe(
    'Horas Úteis: 0h 00m 00s · Férias: 1 dia',
  );
});

it('writes the generation time and period as the Runrun.it report does', () => {
  expect(generatedOnText(new Date('2026-12-10T12:31:38Z'), 'America/Sao_Paulo')).toBe(
    'Relatório gerado em Quinta, 10 de Dezembro de 2026, 09:31 hs',
  );
  expect(periodText('2026-11-11', '2026-12-10')).toBe('Período: De 11/11/2026 Até 10/12/2026');
});
