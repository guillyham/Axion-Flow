// What the personal automation builder offers and names: the boards, projects, types, columns
// (grouped by board), tags and people the person sees, read through the app's shared queries so
// the builder, the cards and Em resumo agree on every name.
import type { TaskTagResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { PickerOption, PickerSection } from '../../components/pickerSections.js';
import {
  allStagesQuery,
  boardsQuery,
  followablePeopleQuery,
  projectsQuery,
  tagsQuery,
  taskTypesQuery,
} from '../../queries.js';
import type { AutomationNames } from './ruleSentence.js';

export type AutomationChoices = {
  names: AutomationNames;
  boards: PickerOption[];
  projects: PickerOption[];
  taskTypes: PickerOption[];
  /** Every column, under its board's name. */
  stageSections: PickerSection<PickerOption>[];
  tags: TaskTagResponse[];
  /** The company's people, me first and marked "(você)". */
  people: PickerOption[];
  /** The first list that could not be read, if any. */
  error: Error | null;
};

/** A lookup by id over a list, for the sentence's names. */
function namesById(items: readonly PickerOption[] | undefined) {
  const byId = new Map((items ?? []).map((item) => [item.id, item.name]));
  return (id: string) => byId.get(id);
}

function sectionsByBoard(
  stages: readonly { id: string; name: string; boardId: string; boardName: string }[],
): PickerSection<PickerOption>[] {
  const sections = new Map<string, PickerSection<PickerOption>>();
  for (const stage of stages) {
    const section = sections.get(stage.boardId) ?? { heading: stage.boardName, options: [] };
    section.options.push({ id: stage.id, name: stage.name });
    sections.set(stage.boardId, section);
  }
  return [...sections.values()];
}

export function useAutomationChoices(meId: string): AutomationChoices {
  const { t } = useTranslation();
  const boards = useQuery(boardsQuery);
  const projects = useQuery(projectsQuery);
  const taskTypes = useQuery(taskTypesQuery);
  const stages = useQuery(allStagesQuery);
  const tags = useQuery(tagsQuery);
  const people = useQuery(followablePeopleQuery);

  const me = people.data?.find((person) => person.id === meId);
  const others = (people.data ?? []).filter((person) => person.id !== meId);
  const peopleOptions = me
    ? [{ id: me.id, name: t('personalAutomations.actions.you', { name: me.name }) }, ...others]
    : others;

  return {
    names: {
      meId,
      boards: namesById(boards.data),
      projects: namesById(projects.data),
      taskTypes: namesById(taskTypes.data),
      stages: namesById(stages.data),
      tags: namesById(tags.data),
      people: namesById(people.data),
    },
    boards: boards.data ?? [],
    projects: projects.data ?? [],
    taskTypes: taskTypes.data ?? [],
    stageSections: sectionsByBoard(stages.data ?? []),
    tags: tags.data ?? [],
    people: peopleOptions,
    // Not tags: a person who sees no tags gets a 404 there (queries.ts), which is no error here.
    error:
      boards.error ?? projects.error ?? taskTypes.error ?? stages.error ?? people.error ?? null,
  };
}
