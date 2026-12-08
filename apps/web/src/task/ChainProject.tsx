// "Projeto" in Tarefas encadeadas, beside "Vai para" (owner request 2026-12-06): the project of the
// task a "Criar em outro quadro" rule creates from this one. A specification task lives in one
// project while its Dev work belongs to another, so the task may choose, per rule, instead of the
// rule copying its own project. Its follow-ups (Revisão, Teste) then take that project from it.
// It behaves like "Vai para" (ChainDestination.tsx): a searchable select (SelectField.tsx) for
// whoever may edit the task, the
// same words as text for anyone else, and once the rule has created its task a record ("Foi para
// o projeto web build 01") that no longer changes.
import type { ProjectResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { projectsByClient } from '../components/projectGroups.js';
import { SelectField, type SelectChoiceGroup } from '../components/SelectField.js';
import { ownWrites } from '../live/ownWrites.js';
import { clientsQuery, keys, projectsQuery } from '../queries.js';
import { isClosedProject, pickable } from '../settings/listFilter.js';
import type { PlanningGroup as Group } from './planningRows.js';

/** This task's own project, by name; null when it has none or the person does not see it. */
function useOwnProjectName(sourceProjectId: string | null): string | null {
  const { data: projects = [] } = useQuery(projectsQuery);
  return projects.find((project) => project.id === sourceProjectId)?.name ?? null;
}

/** "Vai para o projeto web build 01, escolhido nesta tarefa", or this task's own project. */
function goesToProjectText(t: TFunction, group: Group, ownName: string | null): string {
  if (group.chosenProject !== null) {
    return t('planning.goesToProjectChosen', { project: group.chosenProject.name });
  }
  if (ownName === null) return t('planning.goesToOwnProject');
  return t('planning.goesToProject', { project: ownName });
}

/**
 * "Projeto" for one rule: the record of where the created task went, once the rule created it;
 * before that, the select for whoever may edit the task, or the same words as text.
 */
export function ChainProject({
  taskNumber,
  sourceProjectId,
  group,
  canEdit,
}: {
  taskNumber: number;
  /** This task's own project: where the rule's task goes unless another is chosen. */
  sourceProjectId: string | null;
  group: Group;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const ownName = useOwnProjectName(sourceProjectId);
  if (group.createdTask !== null) {
    const { projectName } = group.createdTask;
    if (projectName === null) return null;
    return (
      <p className="planning__goes planning__went">
        {t('planning.wentToProject', { project: projectName })}
      </p>
    );
  }
  if (canEdit) {
    return (
      <ProjectField
        taskNumber={taskNumber}
        sourceProjectId={sourceProjectId}
        ownName={ownName}
        group={group}
      />
    );
  }
  return <p className="planning__goes">{goesToProjectText(t, group, ownName)}</p>;
}

/** The first option: this task's project by name, or that it has none, or one the person cannot see. */
function ownProjectOption(t: TFunction, sourceProjectId: string | null, ownName: string | null) {
  if (sourceProjectId === null) return t('planning.projectOwnNone');
  if (ownName === null) return t('planning.projectOwnHidden');
  return t('planning.projectOwn', { project: ownName });
}

/**
 * The projects the rule's task may go to instead, under their client: the ones the Projeto picker
 * of the task screen offers (open, or the one chosen), without this task's own (the first option
 * already is it). There is no "Sem projeto": every task belongs to a project.
 */
function choosableProjects(
  projects: readonly ProjectResponse[],
  sourceProjectId: string | null,
  chosenId: string | null,
) {
  return pickable(projects, isClosedProject, chosenId).filter(
    (project) => project.id !== sourceProjectId,
  );
}

/**
 * "Projeto": this task's own project, or another chosen for the rule's task only. Saved as soon as
 * it is picked; the first option gives the choice back to this task's project.
 */
function ProjectField({
  taskNumber,
  sourceProjectId,
  ownName,
  group,
}: {
  taskNumber: number;
  sourceProjectId: string | null;
  ownName: string | null;
  group: Group;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const client = useQueryClient();
  const { data: projects = [] } = useQuery(projectsQuery);
  const { data: clients = [] } = useQuery(clientsQuery);
  const save = useMutation({
    mutationFn: (projectId: string | null) =>
      api.setPlannedProject(taskNumber, group.automationId, projectId),
    onSuccess: (planning) => {
      ownWrites.rememberPlanningSaved(taskNumber);
      client.setQueryData(keys.taskPlanning(taskNumber), planning);
    },
  });
  const chosenId = group.chosenProject?.id ?? null;
  const sections = projectsByClient(
    choosableProjects(projects, sourceProjectId, chosenId),
    clients,
    t('newTask.projectGeneral'),
  );
  // This task's own project first, loose; then the others under their client.
  const choiceGroups: SelectChoiceGroup[] = [
    {
      heading: null,
      choices: [{ value: '', label: ownProjectOption(t, sourceProjectId, ownName) }],
    },
    ...sections.map((section) => ({
      heading: section.heading,
      choices: section.options.map((project) => ({ value: project.id, label: project.name })),
    })),
  ];

  return (
    <div className="planning__target planning__target--project">
      <label htmlFor={selectId}>{t('planning.project')}</label>
      <SelectField
        id={selectId}
        label={t('planning.project')}
        className="planning__target-select"
        value={chosenId ?? ''}
        groups={choiceGroups}
        disabled={save.isPending}
        onChange={(projectId) => save.mutate(projectId || null)}
      />
      {chosenId !== null && (
        <small className="planning__target-note">{t('planning.projectChosenHere')}</small>
      )}
      {save.isError && (
        <span className="planning__error" role="alert">
          {save.error.message}
        </span>
      )}
    </div>
  );
}
