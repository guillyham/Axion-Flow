import { foldedLike as like } from '@rr/db';
// The small groups of "Buscar em tudo": boards, projects, clients and people whose name has every
// typed word, among those the actor can see, by name, at most SEARCH_GROUP_LIMIT of each.
//
// A plain LIKE is enough here: a company has hundreds of these, not tens of thousands, and the
// foldedLike helper removes accents/case and uses a deterministic collation.
import {
  boards,
  clients,
  projects,
  users,
  visibleBoardIds,
  visibleClientIds,
  visibleProjectIds,
  visibleUserIds,
  type Db,
} from '@rr/db';
import { SEARCH_GROUP_LIMIT, type Actor, type SearchResponse } from '@rr/shared';
import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

/** `%` and `_` are wildcards in LIKE; a person typing them means the characters themselves. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Every word somewhere in one of the columns. */
export function hasEveryWord(words: string[], ...columns: PgColumn[]): SQL | undefined {
  return and(
    ...words.map((word) => or(...columns.map((column) => like(column, `%${escapeLike(word)}%`)))),
  );
}

type Groups = Omit<SearchResponse, 'tasks'>;

/** The boards, projects, clients and people matching the words. Empty groups for no words. */
export async function searchByName(db: Db, actor: Actor, words: string[]): Promise<Groups> {
  if (words.length === 0) return { boards: [], projects: [], clients: [], people: [] };

  const [foundBoards, foundProjects, foundClients, foundPeople] = await Promise.all([
    db
      .select({ id: boards.id, name: boards.name })
      .from(boards)
      .where(and(hasEveryWord(words, boards.name), inArray(boards.id, visibleBoardIds(db, actor))))
      .orderBy(asc(boards.name))
      .limit(SEARCH_GROUP_LIMIT),
    db
      .select({ id: projects.id, name: projects.name, clientName: clients.name })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(
        and(hasEveryWord(words, projects.name), inArray(projects.id, visibleProjectIds(db, actor))),
      )
      .orderBy(asc(projects.isClosed), asc(projects.name))
      .limit(SEARCH_GROUP_LIMIT),
    db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(
        and(hasEveryWord(words, clients.name), inArray(clients.id, visibleClientIds(db, actor))),
      )
      .orderBy(desc(clients.isActive), asc(clients.name))
      .limit(SEARCH_GROUP_LIMIT),
    db
      .select({ id: users.id, name: users.name, username: users.username })
      .from(users)
      .where(
        and(
          hasEveryWord(words, users.name, users.username),
          inArray(users.id, visibleUserIds(db, actor)),
        ),
      )
      .orderBy(desc(users.isActive), asc(users.name))
      .limit(SEARCH_GROUP_LIMIT),
  ]);
  return {
    boards: foundBoards,
    projects: foundProjects,
    clients: foundClients,
    people: foundPeople,
  };
}
