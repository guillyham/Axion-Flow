// What the Horas por projeto exports (PDF and XLSX) list, built from the same HoursReport the
// screen shows, in the order and words of Runrun.it's "Horas por projeto" PDF: a client summary
// (total, then clients), then one block per person in name order (total, each client, its
// projects). Within a block clients and projects with the most hours come first.
import { reportDuration, type HoursReport } from '@rr/shared';
import { displayDate } from './timesheet-table.js';

/** One line of a table: the total, a client, or a project under its client. */
export type HoursLine = {
  level: 'total' | 'client' | 'project';
  name: string;
  seconds: number;
  /** What the share divides by: the report's total, or the person's Horas Úteis. */
  denominator: number;
};

export type PersonBlock = {
  name: string;
  usefulSeconds: number;
  timeOffDays: number;
  lines: HoursLine[];
};

type Amount = { name: string; seconds: number };

/** Most hours first; equal hours by name. */
function byHours(first: Amount, second: Amount): number {
  return second.seconds - first.seconds || first.name.localeCompare(second.name, 'pt-BR');
}

/** The Resumo por Cliente table: the total, then each client. */
export function clientSummary(report: HoursReport): HoursLine[] {
  const total = report.totalSeconds;
  return [
    { level: 'total', name: 'Total', seconds: total, denominator: total },
    ...[...report.clients].sort(byHours).map((client) => ({
      level: 'client' as const,
      name: client.name,
      seconds: client.seconds,
      denominator: total,
    })),
  ];
}

/** One block per person (the report already lists people by name), shares of Horas Úteis. */
export function personBlocks(report: HoursReport): PersonBlock[] {
  return report.people.map((person) => {
    const line = (level: HoursLine['level'], amount: Amount): HoursLine => ({
      level,
      name: amount.name,
      seconds: amount.seconds,
      denominator: person.usefulSeconds,
    });
    const clientLines = [...person.clients]
      .sort(byHours)
      .flatMap((client) => [
        line('client', client),
        ...[...client.projects].sort(byHours).map((project) => line('project', project)),
      ]);
    return {
      name: person.name,
      usefulSeconds: person.usefulSeconds,
      timeOffDays: person.timeOffDays,
      lines: [line('total', { name: 'Total', seconds: person.seconds }), ...clientLines],
    };
  });
}

/** The line's share of its denominator (1 = 100%), or null when there is nothing to divide by. */
export function hoursShare(line: HoursLine): number | null {
  return line.denominator > 0 ? line.seconds / line.denominator : null;
}

/** Under a person's name: Horas Úteis, and Férias days as the screen shows them. */
export function usefulHoursText(person: Pick<PersonBlock, 'usefulSeconds' | 'timeOffDays'>) {
  const useful = `Horas Úteis: ${reportDuration(person.usefulSeconds)}`;
  if (person.timeOffDays <= 0) return useful;
  const days = person.timeOffDays === 1 ? 'dia' : 'dias';
  return `${useful} · Férias: ${person.timeOffDays} ${days}`;
}

const weekdays = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const months = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

/** "Relatório gerado em Quinta, 10 de Dezembro de 2026, 09:31 hs", in the company's time zone. */
export function generatedOnText(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const weekday = weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `Relatório gerado em ${weekday}, ${day} de ${months[month - 1]} de ${year}, ${parts.hour}:${parts.minute} hs`;
}

/** "Período: De 11/11/2026 Até 10/12/2026". */
export function periodText(from: string, to: string): string {
  return `Período: De ${displayDate(from)} Até ${displayDate(to)}`;
}
