// The small buttons beside Projeto, Quadro and Tipo in the task summary (TaskSummary.tsx). Each opens
// the searchable picker of the new-task form (SearchPicker), with the same lists: projects under
// their client, the boards with the newest sprint first, the types with their colour and time.
// Tipo can also be taken off ("Sem tipo", on top of the list), as the summary always allowed. A
// task is always on a board and in a project (owner decision 2026-12-04, docs/features.md "Projeto
// obrigatório"), so Quadro and Projeto have no such row; an older task saved without a project
// still reads "Sem projeto" until one is picked.
import type { TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { boardsForNewTask } from '../components/newTaskBoards.js';
import { Pencil } from '../components/icons.js';
import { TypeOption } from '../components/TypeOption.js';
import type { PickerOption, PickerSection } from '../components/pickerSections.js';
import { projectsByClient } from '../components/projectGroups.js';
import { SearchPicker } from '../components/SearchPicker.js';
import { boardsQuery, clientsQuery, projectsQuery, taskTypesQuery } from '../queries.js';
import { isClosedProject, isHiddenType, pickable } from '../settings/listFilter.js';

/** The id of the "Sem tipo" row; picking it clears the field. */
const NONE_ID = '';

const changeIcon = <Pencil size={13} />;

/** A loose first section with the row that clears the field. */
function noneSection(name: string): PickerSection<PickerOption> {
  return { heading: null, options: [{ id: NONE_ID, name }] };
}

/** The picked id, or null for the "Sem …" row. */
const pickedOrNone = (id: string) => (id === NONE_ID ? null : id);

export function ChangeProject({
  projectId,
  onPick,
}: {
  projectId: string | null;
  onPick: (projectId: string) => void;
}) {
  const { t } = useTranslation();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  const sections = projectsByClient(
    pickable(projects.data ?? [], isClosedProject, projectId),
    clients.data ?? [],
    t('newTask.projectGeneral'),
  );
  return (
    <SearchPicker
      label={t('taskScreen.project')}
      iconButton={{ label: t('taskScreen.changeProject'), icon: changeIcon }}
      sections={sections}
      chosenId={projectId}
      placeholder={t('taskScreen.noProject')}
      searchPlaceholder={t('picker.searchProjects')}
      onPick={onPick}
    />
  );
}

export function ChangeType({
  typeId,
  onPick,
}: {
  typeId: string | null;
  onPick: (typeId: string | null) => void;
}) {
  const { t } = useTranslation();
  const types = useQuery(taskTypesQuery);
  const typeOptions = pickable(types.data ?? [], isHiddenType, typeId);
  return (
    <SearchPicker
      label={t('taskScreen.type')}
      iconButton={{ label: t('taskScreen.changeType'), icon: changeIcon }}
      sections={[noneSection(t('taskScreen.noType')), { heading: null, options: typeOptions }]}
      chosenId={typeId ?? NONE_ID}
      placeholder={t('taskScreen.noType')}
      searchPlaceholder={t('picker.search')}
      onPick={(id) => onPick(pickedOrNone(id))}
      renderOption={(option) => {
        const type = typeOptions.find((candidate) => candidate.id === option.id);
        return type ? (
          <TypeOption type={type} />
        ) : (
          <span className="search-picker__name">{option.name}</span>
        );
      }}
    />
  );
}

export function ChangeBoard({
  task,
  onPick,
}: {
  task: TaskResponse;
  onPick: (boardId: string) => void;
}) {
  const { t } = useTranslation();
  const boards = useQuery(boardsQuery);
  return (
    <SearchPicker
      label={t('taskScreen.board')}
      iconButton={{ label: t('taskScreen.changeBoard'), icon: changeIcon }}
      sections={[{ heading: null, options: boardsForNewTask(boards.data ?? []) }]}
      chosenId={task.boardId}
      placeholder={t('taskScreen.board')}
      searchPlaceholder={t('picker.search')}
      onPick={onPick}
    />
  );
}
