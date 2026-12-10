// Column order and worksheet names follow the supplied Timesheet Por Cliente workbook.
import type { ReportTimeData } from './time-data.js';

export const timesheetColumns = [
  'Quadro',
  'Cliente',
  'Projeto',
  'Tipo',
  'Equipe',
  'Centro de custo',
  'Usuário',
  'ID da tarefa principal',
  'Título da tarefa principal',
  'ID da Tarefa',
  'Título da tarefa',
  'Urgente',
  'Data',
  'Total de horas',
  'Horas registradas automaticamente?',
  'Etapa',
  'Tags',
  'Código customizado de cliente',
];
export const justificationColumns = [
  'Data',
  'Usuário',
  'Justificativa',
  'ID da Tarefa',
  'Título da tarefa',
];
export type ReportCell = string | number | Date | null;

type Membership = ReportTimeData['memberships'][number];

/** Earlier joined first; teams joined at the same moment by name. */
function joinOrder(first: Membership, second: Membership): number {
  const byDate = first.joinedAt.getTime() - second.joinedAt.getTime();
  return byDate !== 0 ? byDate : first.name.localeCompare(second.name, 'pt-BR');
}

/**
 * The one team a line names, as the Runrun.it export does: the filtered team, or else the first
 * team the person joined (owner, 2026-12-10). Empty for a person in no team.
 */
function teamOf(userId: string, data: Pick<ReportTimeData, 'filters' | 'memberships'>): string {
  const teamsOfPerson = data.memberships
    .filter((member) => member.userId === userId)
    .filter((member) => !data.filters.teamId || member.id === data.filters.teamId)
    .sort(joinOrder);
  return teamsOfPerson[0]?.name ?? '';
}

/** The lines of `data.rows`, with their people's team and their tasks' tags from `data`. */
export function timesheetRows(
  data: Pick<ReportTimeData, 'rows' | 'filters' | 'memberships' | 'taskTagRows'>,
): ReportCell[][] {
  return data.rows.map((row) => [
    row.board,
    row.client,
    row.project,
    row.type,
    teamOf(row.userId, data),
    null,
    row.user,
    row.mainTaskNumber,
    row.mainTaskTitle,
    row.taskNumber,
    row.taskTitle,
    row.urgent ? 'Sim' : 'Não',
    new Date(`${row.workedOn}T00:00:00Z`),
    row.seconds / 3600,
    row.source === 'timer' ? 'Sim' : row.source === 'manual' ? 'Não' : 'Não informado',
    row.stage,
    data.taskTagRows
      .filter((tag) => tag.taskId === row.taskId)
      .map((tag) => tag.name)
      .sort()
      .join(', '),
    row.clientCode,
  ]);
}

export function justificationRows(data: Pick<ReportTimeData, 'justifications'>): ReportCell[][] {
  return data.justifications.map((row) => [
    new Date(`${row.date}T00:00:00Z`),
    row.user,
    row.reason ? `${row.reason}${row.details ? `: ${row.details}` : ''}` : row.details,
    null,
    null,
  ]);
}

export function displayDate(day: string): string {
  return day.split('-').reverse().join('/');
}
