// Tarefas encadeadas (§22; task.dc.html): the main task and its follow-ups in order, as a timeline
// at the foot of the details column. This task's line says its time limit and where its comments
// can go ("Duração máxima 8h · comentários podem ir para a #N"); the follow-up right after it says
// it is offered when this one is delivered. A main task delivered again after a reopen gets a new
// round of its chain (spec §22): those follow-ups say their round ("Revisão · rodada 2"). Each step
// still to be created names who will do it (owner, 2026-12-03; ChainFollowupItem.tsx).
//
// It also holds what the Planejamento section did before the two merged (owner's combined design,
// 2026-12-03; docs/design/automations/cross-board-chain.md): on a task a "Criar em outro quadro"
// rule acts on, "Vai para", "Projeto" and "Título" sit under the heading, and the tasks the rule will create are steps
// with their person and the hours planning poker agreed (ChainRuleItem.tsx), in order: the task's
// own chain steps, then the rule's steps that chain does not list. The foot says who agreed the
// hours and when, and their total. A task no rule acts on looks as it did before.
import type { ChainTaskResponse, TaskPlanningResponse, TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertIcon } from '../components/icons.js';
import { taskPlanningQuery } from '../queries.js';
import { formatHoursInput } from '../time/hoursInput.js';
import { ChainDestination } from './ChainDestination.js';
import { ChainFollowupItem } from './ChainFollowupItem.js';
import { ChainItem, itemState, TaskName } from './ChainItem.js';
import { offeredFollowupId } from './chainNext.js';
import { ChainRuleItem } from './ChainRuleItem.js';
import {
  chainSteps,
  plannedTotalMinutes,
  rowsByType,
  rowsMissingHours,
  type RuleCreatedRow,
} from './planningRows.js';

/** "03/12": the day the hours were last agreed, where the person is. */
const dayAndMonth = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

type Props = {
  task: TaskResponse;
  creatingFollowupId: string | null;
  onCreate: (followupId: string) => void;
};

export function ChainPanel({ task, creatingFollowupId, onCreate }: Props) {
  const { t } = useTranslation();
  const headingId = useId();
  const { main, followups } = task.chain;
  // A follow-up whose main task the person does not see has no `main`, but is no main task.
  const isMainTask = main === null && task.chain.isMainHidden !== true;
  const nextFollowupId = offeredFollowupId(task.number, followups);
  const { data: planning } = useQuery(taskPlanningQuery(task.number));
  // Board rules act on this task's own chain only when it is the main task.
  const groups = isMainTask ? (planning?.groups ?? []) : [];
  const createdByRule = rowsByType(isMainTask ? planning : undefined);
  const steps = chainSteps(followups, createdByRule);
  const canEditPlanning = planning?.canEdit ?? false;

  return (
    <section className="chain" aria-labelledby={headingId}>
      <h2 className="chain__heading" id={headingId}>
        {t('chain.title')}
        <span className="chain__hint">
          {' · '}
          {groups.length > 0 ? t('chain.hintPlanned') : t('chain.hint')}
        </span>
      </h2>
      {groups.map((group) => (
        <ChainDestination
          key={group.automationId}
          taskNumber={task.number}
          sourceBoardId={task.boardId}
          sourceProjectId={task.projectId}
          sourceTitle={task.title}
          group={group}
          canEdit={canEditPlanning}
          showsName={groups.length > 1}
        />
      ))}
      {steps.length === 0 ? (
        <p className="chain__empty">{t('chain.none')}</p>
      ) : (
        <ol className="chain__list">
          <MainItem task={task} main={main} plannedFrom={planning?.plannedFrom ?? null} />
          {steps.map((step) =>
            step.kind === 'own' ? (
              <ChainFollowupItem
                key={step.followup.id}
                task={task}
                followup={step.followup}
                planned={step.planned}
                canEditPlanning={canEditPlanning}
                isNext={step.followup.id === nextFollowupId}
                isCreating={creatingFollowupId === step.followup.id}
                onCreate={() => onCreate(step.followup.id)}
              />
            ) : (
              <ChainRuleItem
                key={`${step.planned.group.automationId}-${step.planned.row.typeId}`}
                taskNumber={task.number}
                planned={step.planned}
                name={step.planned.row.typeName}
                canEdit={canEditPlanning}
              />
            ),
          )}
        </ol>
      )}
      {groups.length > 0 && planning && (
        <PlanningFoot planning={planning} createdByRule={createdByRule} />
      )}
    </section>
  );
}

/**
 * The chain's main task: this task when `main` is null, else the one this follows, or a line that
 * says it is out of the person's sight (`isMainHidden`: no number, no title, no link). On a task a
 * board rule created (or one of its follow-ups), it also says whose Planejamento gave the hours.
 */
function MainItem({
  task,
  main,
  plannedFrom,
}: {
  task: TaskResponse;
  main: ChainTaskResponse | null;
  plannedFrom: TaskPlanningResponse['plannedFrom'];
}) {
  const { t } = useTranslation();
  const from = plannedFromText(t, plannedFrom);
  if (main === null && task.chain.isMainHidden === true) {
    return (
      <ChainItem
        state="open"
        head={<span className="chain__type">{t('chain.hiddenTask')}</span>}
        sub={withNote(t('chain.main'), from)}
      />
    );
  }
  if (main === null) {
    return (
      <ChainItem
        state="current"
        head={<TaskName number={task.number} name={task.title} isCurrent />}
        sub={withNote(t('chain.main'), from)}
      />
    );
  }
  return (
    <ChainItem
      state={itemState(main, task.number)}
      head={<TaskName number={main.number} name={main.title} link />}
      sub={withNote(`${t('chain.main')} · ${main.stageName}`, from)}
    />
  );
}

/** "do Planejamento de" and the task number, or nothing for a task no board rule created. */
function plannedFromText(t: TFunction, plannedFrom: TaskPlanningResponse['plannedFrom']) {
  if (plannedFrom === null) return null;
  if (plannedFrom.taskNumber === null) return t('planning.fromHiddenPlanning');
  return t('planning.fromPlanning', { number: plannedFrom.taskNumber });
}

function withNote(text: string, note: string | null): string {
  return note === null ? text : `${text} · ${note}`;
}

/** "Combinado em 03/12 por Felipe", the total of the planned hours, and what still lacks hours. */
function PlanningFoot({
  planning,
  createdByRule,
}: {
  planning: TaskPlanningResponse;
  createdByRule: Map<string, RuleCreatedRow>;
}) {
  const { t } = useTranslation();
  const lastChange = planning.lastChange;
  const missing = rowsMissingHours(createdByRule);
  return (
    <>
      <div className="chain__foot">
        <span>
          {lastChange &&
            t('planning.combined', {
              day: dayAndMonth.format(new Date(lastChange.at)),
              name: lastChange.by.name,
            })}
        </span>
        <span>
          {t('planning.total')}{' '}
          <strong>{formatHoursInput(plannedTotalMinutes(createdByRule))}</strong>
        </span>
      </div>
      {missing.length > 0 && (
        <p className="planning__missing">
          <AlertIcon />
          {t('planning.missing', { types: missing.join(', ') })}
        </p>
      )}
    </>
  );
}
