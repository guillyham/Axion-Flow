// Who may see a project that is not "Visível para todos" (Runrun.it's "Apenas usuários
// selecionados"): the people and the teams chosen in the project's Configurações › Visibilidade.
// The rule itself, with those who see every project anyway, lives in visibility.ts.
// Created in migration 0041_project_viewers.
import { index, pgTable, primaryKey } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { projects } from './clients.js';
import { companyId, teams, users } from './org.js';

/** One row per project and person chosen to see it. */
export const projectViewers = pgTable(
  'project_viewers',
  {
    projectId: ulid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    // "The projects this person was chosen for": visibility starts from the person.
    index('project_viewers_user_id_idx').on(t.userId),
  ],
);

/** One row per project and team chosen to see it: every person in the team sees the project. */
export const projectViewerTeams = pgTable(
  'project_viewer_teams',
  {
    projectId: ulid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    teamId: ulid('team_id')
      .notNull()
      .references(() => teams.id),
    companyId: companyId(),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.teamId] }),
    index('project_viewer_teams_team_id_idx').on(t.teamId),
  ],
);
