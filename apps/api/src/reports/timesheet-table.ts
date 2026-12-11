// Column order and worksheet names follow the supplied Timesheet Por Cliente workbook.
import { isAutomaticImport } from '@rr/shared';
import type { TaskGroup } from './task-groups.js';
import type { ReportTimeData } from './time-data.js';
import type { TimeRecord } from './time-records.js';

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

/** A line of the timesheet: a time entry, or with "Agrupar tarefas" a task with its hours summed. */
export type TimesheetLine = TimeRecord | TaskGroup;

/** The lines of a timesheet with what their columns are read from. */
export type TimesheetLines = Pick<ReportTimeData, 'filters' | 'memberships' | 'taskTagRows'> & {
  rows: TimesheetLine[];
};

const isTaskGroup = (line: TimesheetLine): line is TaskGroup => 'people' in line;

/** Who worked the time of a line. */
export function peopleOf(line: TimesheetLine): { id: string; name: string }[] {
  return isTaskGroup(line) ? line.people : [{ id: line.userId, name: line.user }];
}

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
function teamOf(userId: string, data: Pick<TimesheetLines, 'filters' | 'memberships'>): string {
  const teamsOfPerson = data.memberships
    .filter((member) => member.userId === userId)
    .filter((member) => !data.filters.teamId || member.id === data.filters.teamId)
    .sort(joinOrder);
  return teamsOfPerson[0]?.name ?? '';
}

/**
 * "Horas registradas automaticamente?": the timer's time is, time typed by hand is not, and
 * imported time says which it was in Runrun.it (`isAutomaticImport`).
 */
function automaticallyRegistered(row: Pick<TimeRecord, 'source' | 'startedAt' | 'note'>): string {
  if (row.source === 'timer') return 'Sim';
  if (row.source === 'manual') return 'Não';
  return isAutomaticImport(row) ? 'Sim' : 'Não';
}

/** The same question for a task: "Parcialmente" when only some of its time was. */
function groupAutomaticallyRegistered(group: TaskGroup): string {
  if (group.isAllAutomatic) return 'Sim';
  return group.isPartlyAutomatic ? 'Parcialmente' : 'Não';
}

/** Distinct names in alphabetical order, as one cell. */
function nameList(names: string[]): string {
  const distinct = [...new Set(names.filter((name) => name !== ''))];
  return distinct.sort((first, second) => first.localeCompare(second, 'pt-BR')).join(', ');
}

const dateCell = (day: string) => new Date(`${day}T00:00:00Z`);

/** The day of a task worked on one day only, or from its first to its last day, as text. */
function groupDays(group: TaskGroup): ReportCell {
  if (group.firstDay === group.lastDay) return dateCell(group.firstDay);
  return `${displayDate(group.firstDay)} a ${displayDate(group.lastDay)}`;
}

/** The columns that can differ between the entries of one task. */
function entryColumns(line: TimesheetLine) {
  if (isTaskGroup(line))
    return {
      day: groupDays(line),
      automatically: groupAutomaticallyRegistered(line),
      stage: nameList(line.stages),
    };
  return {
    day: dateCell(line.workedOn),
    automatically: automaticallyRegistered(line),
    stage: line.stage,
  };
}

/** The lines of `data.rows`, with their people's team and their tasks' tags from `data`. */
export function timesheetRows(data: TimesheetLines): ReportCell[][] {
  return data.rows.map((row) => {
    const people = peopleOf(row);
    const { day, automatically, stage } = entryColumns(row);
    return [
      row.board,
      row.client,
      row.project,
      row.type,
      nameList(people.map((person) => teamOf(person.id, data))),
      null,
      nameList(people.map((person) => person.name)),
      row.mainTaskNumber,
      row.mainTaskTitle,
      row.taskNumber,
      row.taskTitle,
      row.urgent ? 'Sim' : 'Não',
      day,
      row.seconds / 3600,
      automatically,
      stage,
      data.taskTagRows
        .filter((tag) => tag.taskId === row.taskId)
        .map((tag) => tag.name)
        .sort()
        .join(', '),
      row.clientCode,
    ];
  });
}

export function justificationRows(data: Pick<ReportTimeData, 'justifications'>): ReportCell[][] {
  return data.justifications.map((row) => [
    dateCell(row.date),
    row.user,
    row.reason ? `${row.reason}${row.details ? `: ${row.details}` : ''}` : row.details,
    null,
    null,
  ]);
}

export function displayDate(day: string): string {
  return day.split('-').reverse().join('/');
}
