// Report choices include archived clients, projects and boards because historical work still counts.
// Each person carries the visible teams they are in, so the form lists only an Equipe's people.
import {
  boards,
  clients,
  companies,
  projects,
  tags,
  teamMembers,
  teams,
  users,
  visibleBoardIds,
  visibleClientIds,
  visibleProjectIds,
  visibleTeamIds,
  visibleUserIds,
  type Db,
} from '@rr/db';
import {
  localDate,
  type Actor,
  type ReportFilters,
  type ReportOptions,
  type ReportPeriod,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { seenPeople, seenTimeOf } from '../commands/permissions.js';

export async function reportOptions(db: Db, actor: Actor, now: Date): Promise<ReportOptions> {
  const [company] = await db.select().from(companies).where(eq(companies.id, actor.companyId));
  const seen = await seenTimeOf(db, actor);
  const [clientRows, projectRows, boardRows, teamRows, userRows, tagRows, memberRows] =
    await Promise.all([
      db
        .select({ id: clients.id, name: clients.name })
        .from(clients)
        .where(inArray(clients.id, visibleClientIds(db, actor)))
        .orderBy(asc(clients.name)),
      db
        .select({ id: projects.id, name: projects.name, clientId: projects.clientId })
        .from(projects)
        .where(inArray(projects.id, visibleProjectIds(db, actor)))
        .orderBy(asc(projects.name)),
      db
        .select({ id: boards.id, name: boards.name })
        .from(boards)
        .where(inArray(boards.id, visibleBoardIds(db, actor)))
        .orderBy(asc(boards.name)),
      db
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .where(inArray(teams.id, visibleTeamIds(db, actor)))
        .orderBy(asc(teams.name)),
      db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          seen === 'own'
            ? eq(users.id, actor.userId ?? '')
            : and(
                inArray(users.id, visibleUserIds(db, actor)),
                seenPeople(db, actor, seen, users.id),
              ),
        )
        .orderBy(asc(users.name)),
      db
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.companyId, actor.companyId))
        .orderBy(asc(tags.name)),
      db
        .select({ teamId: teamMembers.teamId, userId: teamMembers.userId })
        .from(teamMembers)
        .where(inArray(teamMembers.teamId, visibleTeamIds(db, actor))),
    ]);
  return {
    today: localDate(now, company!.timezone),
    timezone: company!.timezone,
    clients: clientRows,
    projects: projectRows,
    boards: boardRows,
    teams: teamRows,
    users: userRows.map((user) => ({ ...user, teamIds: teamIdsOf(user.id, memberRows) })),
    tags: tagRows,
  };
}

/** The teams `userId` is in, among the memberships read. */
function teamIdsOf(userId: string, memberships: { teamId: string; userId: string }[]): string[] {
  return memberships.filter((row) => row.userId === userId).map((row) => row.teamId);
}

export function reportFilterLabels(filters: ReportFilters, options: ReportOptions): string[] {
  const selected = (
    key: 'boardId' | 'clientId' | 'projectId' | 'teamId' | 'userId',
    choices: { id: string; name: string }[],
    prefix: string,
    all: string,
  ) => {
    const id = filters[key];
    if (!id) return all;
    return `${prefix}: ${choices.find((row) => row.id === id)?.name ?? 'Sem resultados'}`;
  };
  const labels = [
    selected('boardId', options.boards, 'Quadro', 'Todos os quadros'),
    selected('clientId', options.clients, 'Cliente', 'Todos os clientes'),
    selected('projectId', options.projects, 'Projeto', 'Todos os projetos'),
    selected('teamId', options.teams, 'Equipe', 'Todas as equipes'),
    selected('userId', options.users, 'Usuário', 'Todos os usuários'),
  ];
  if (filters.tagIds.length)
    labels.push(
      `Tags: ${filters.tagIds.map((id) => options.tags.find((row) => row.id === id)?.name ?? 'Sem resultados').join(', ')}`,
    );
  return labels;
}

/** The filter labels, saying when the timesheet lists each task once ("Agrupar tarefas"). */
export function withGroupingLabel(labels: string[], groupTasks: boolean): string[] {
  return groupTasks ? [...labels, 'Tarefas agrupadas'] : labels;
}

/** The period's name, as the report form shows it (apps/web pt-BR `reports.periods`). */
const periodLabels: Record<ReportPeriod, string> = {
  today: 'Hoje',
  yesterday: 'Ontem',
  last7: 'Últimos 7 dias',
  last30: 'Últimos 30 dias',
  thisWeek: 'Esta semana',
  lastWeek: 'Semana passada',
  thisMonth: 'Este mês',
  lastMonth: 'Mês passado',
  custom: 'Personalizado',
};

/** The filter labels with the period's name last, as the Runrun.it export cover lists them. */
export function withPeriodLabel(labels: string[], period: ReportPeriod | undefined): string[] {
  return period ? [...labels, periodLabels[period]] : labels;
}
