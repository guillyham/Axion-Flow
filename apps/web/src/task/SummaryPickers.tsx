// The small buttons beside Projeto, Quadro and Tipo in the task summary (TaskSummary.tsx). Each opens
// the searchable picker of the new-task form (SearchPicker), with the same lists: projects under
// their client, the boards with the newest sprint first, the types with their colour and time.
// Projeto and Tipo can also be taken off ("Sem projeto", "Sem tipo", on top of the list), as the
// summary always allowed; a task is always on a board, so Quadro has no such row.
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

/** The id of the "Sem projeto" / "Sem tipo" row; picking it clears the field. */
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
  onPick: (projectId: string | null) => void;
}) {
  const { t } = useTranslation();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  const sections = [
    noneSection(t('taskScreen.noProject')),
    ...projectsByClient(
      pickable(projects.data ?? [], isClosedProject, projectId),
      clients.data ?? [],
      t('newTask.projectGeneral'),
    ),
  ];
  return (
    <SearchPicker
      label={t('taskScreen.project')}
      iconButton={{ label: t('taskScreen.changeProject'), icon: changeIcon }}
      sections={sections}
      chosenId={projectId ?? NONE_ID}
      placeholder={t('taskScreen.noProject')}
      searchPlaceholder={t('picker.searchProjects')}
      onPick={(id) => onPick(pickedOrNone(id))}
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
