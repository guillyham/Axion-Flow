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

/** The lines of `data.rows`, with their people's teams and their tasks' tags from `data`. */
export function timesheetRows(
  data: Pick<ReportTimeData, 'rows' | 'filters' | 'memberships' | 'taskTagRows'>,
): ReportCell[][] {
  return data.rows.map((row) => [
    row.board,
    row.client,
    row.project,
    row.type,
    data.memberships
      .filter(
        (member) =>
          member.userId === row.userId &&
          (!data.filters.teamId || member.id === data.filters.teamId),
      )
      .map((member) => member.name)
      .sort()
      .join(', '),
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
