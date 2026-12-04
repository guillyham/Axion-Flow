// What "Buscar em tudo" lists under the field: the API's answer (`GET /search`) as groups of
// options in a fixed order, and how ↑/↓ walk them. Kept apart from the component so the order and
// the walking are tested without a browser.
import type { SearchResponse, SearchTaskResponse } from '@rr/shared';

/** The groups, in the order the list shows them. Clients come after projects, like Empresa ▾. */
export const SEARCH_GROUPS = ['tasks', 'boards', 'projects', 'clients', 'people'] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

export type SearchOption =
  | { group: 'tasks'; key: string; href: string; task: SearchTaskResponse }
  | {
      group: Exclude<SearchGroup, 'tasks'>;
      key: string;
      name: string;
      /** A second, quieter line: a project's client, a person's username. */
      detail: string | null;
      /**
       * Where choosing it goes, or null while that kind of thing has no screen of its own
       * (projects, clients and people): such an option is shown but cannot be chosen.
       */
      href: string | null;
    };

/** The options of one group, for its heading; groups with no options are left out. */
export type SearchSection = { group: SearchGroup; options: SearchOption[] };

/** The answer as sections, in SEARCH_GROUPS order. */
export function searchSections(response: SearchResponse): SearchSection[] {
  const byGroup: Record<SearchGroup, SearchOption[]> = {
    tasks: response.tasks.map((task) => ({
      group: 'tasks',
      key: `task-${task.number}`,
      href: `/tasks/${task.number}`,
      task,
    })),
    boards: response.boards.map((board) => ({
      group: 'boards',
      key: `board-${board.id}`,
      name: board.name,
      detail: null,
      href: `/boards/${encodeURIComponent(board.id)}`,
    })),
    projects: response.projects.map((project) => ({
      group: 'projects',
      key: `project-${project.id}`,
      name: project.name,
      detail: project.clientName,
      href: null,
    })),
    clients: response.clients.map((client) => ({
      group: 'clients',
      key: `client-${client.id}`,
      name: client.name,
      detail: null,
      href: null,
    })),
    people: response.people.map((person) => ({
      group: 'people',
      key: `person-${person.id}`,
      name: person.name,
      detail: `@${person.username}`,
      href: null,
    })),
  };
  return SEARCH_GROUPS.filter((group) => byGroup[group].length > 0).map((group) => ({
    group,
    options: byGroup[group],
  }));
}

/** Every option of the sections, in list order: what the arrows and `aria-activedescendant` index. */
export function flatOptions(sections: SearchSection[]): SearchOption[] {
  return sections.flatMap((section) => section.options);
}

/**
 * The option ↑ (`step` -1) or ↓ (`step` 1) moves to from `current` (-1: none yet), skipping those
 * that cannot be chosen and wrapping around the ends. -1 when none can be chosen.
 */
export function nextChoosable(options: SearchOption[], current: number, step: 1 | -1): number {
  const count = options.length;
  for (let moved = 1; moved <= count; moved += 1) {
    const start = current === -1 && step === -1 ? count : current;
    const index = (((start + step * moved) % count) + count) % count;
    if (options[index]?.href !== null) return index;
  }
  return -1;
}
