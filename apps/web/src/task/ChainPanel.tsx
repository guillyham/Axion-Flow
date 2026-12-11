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
//
// Per task (owner, 2026-12-10: "a per task option, set a stage ongoing and remove/add stage"):
// on the main task, each step still to be created has a ⋯ menu (Contínua, Mover para cima/baixo,
// Remover etapa) and "+ Adicionar etapa" closes the list. They change this task's chain only: the
// steps a rule creates when a rule acts on the task, else the task's own chain. The task type and
// the board's chain stay as they are; created steps are a record.
//
// The heading ends with the chain's switch (owner, 2026-12-10; ChainSwitch.tsx). Off, the steps stay
// in view greyed out and out of reach, under a line saying delivering creates none of them; a
// follow-up task shows its main task's switch that way, without the switch itself.
import type {
  ChainFollowupResponse,
  ChainTaskResponse,
  TaskPlanningResponse,
  TaskResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { Fragment, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertIcon } from '../components/icons.js';
import { taskPlanningQuery } from '../queries.js';
import { formatHoursInput } from '../time/hoursInput.js';
import { AddChainStep } from './AddChainStep.js';
import { ChainDestination } from './ChainDestination.js';
import { ChainFollowupItem } from './ChainFollowupItem.js';
import { ChainItem, itemState, TaskName } from './ChainItem.js';
import { offeredFollowupId } from './chainNext.js';
import { ChainRuleItem } from './ChainRuleItem.js';
import { ChainStepMenu } from './ChainStepMenu.js';
import { ChainSwitch, useChainSwitch } from './ChainSwitch.js';
import { RuleTasksWaiting } from './RuleTasksWaiting.js';
import { stepMoves } from './chainStepEdits.js';
import {
  chainSteps,
  plannedTotalMinutes,
  rowsByType,
  rowsMissingHours,
  type RuleCreatedRow,
} from './planningRows.js';
import { taskRights } from './taskRights.js';
import {
  useOwnStepEditing,
  useRuleStepEditing,
  type OwnStepEditing,
  type RuleStepEditing,
} from './useChainStepEditing.js';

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
  const own = useOwnStepEditing(task);
  const rule = useRuleStepEditing(task.number);
  // The chain is the main task's: it changes there, by whoever may edit the task.
  const canEditOwn = isMainTask && taskRights(task).canEdit;
  const ownMenu = (followup: ChainFollowupResponse) =>
    canEditOwn ? ownStepMenu(own, followup) : null;
  // A step both chains have: the rule creates it, so only its Contínua (it moves with the chain).
  const ruleMenu = (planned: RuleCreatedRow, isInOwnChain = false) =>
    canEditPlanning ? ruleStepMenu(rule, planned, isInOwnChain) : null;
  const chainSwitch = useChainSwitch(task);
  // Nothing to switch on a main task with no steps and no rule, unless it is off: then it stays,
  // to be turned on again.
  const hasSwitch = isMainTask && (steps.length > 0 || groups.length > 0 || !chainSwitch.isOn);
  // The one line under the title: what delivering does, or that the chain is off and why.
  const chainHint = () => {
    if (!chainSwitch.isOn) return isMainTask ? t('chain.off') : t('chain.offOnMain');
    return groups.length > 0 ? t('chain.hintPlanned') : t('chain.hint');
  };

  // No chain yet (owner, 2026-12-10): one quiet line to add a first step, or nothing for
  // whoever may not; the full block, title and switch included, comes with the first step.
  const hasNoChain = isMainTask && steps.length === 0 && groups.length === 0 && chainSwitch.isOn;
  if (hasNoChain) {
    if (!canEditOwn) return null;
    return (
      <section className="chain chain--empty" aria-label={t('chain.title')}>
        <AddStep task={task} groups={groups} own={own} rule={null} text={t('chain.addFirstStep')} />
      </section>
    );
  }

  return (
    <section
      className={chainSwitch.isOn ? 'chain' : 'chain chain--off'}
      aria-labelledby={headingId}
    >
      <div className="chain__top">
        <h2 className="chain__heading" id={headingId}>
          {t('chain.title')}
        </h2>
        {hasSwitch && <ChainSwitch state={chainSwitch} canEdit={taskRights(task).canEdit} />}
      </div>
      <p className={chainSwitch.isOn ? 'chain__hint' : 'chain__hint chain__hint--off'}>
        {chainHint()}
      </p>
      {/* Off, the steps stay in view as they are, greyed out and out of reach (inert). */}
      <div className="chain__content" inert={!chainSwitch.isOn}>
        {groups.map((group) => (
          <Fragment key={group.automationId}>
            <ChainDestination
              taskNumber={task.number}
              sourceBoardId={task.boardId}
              sourceProjectId={task.projectId}
              sourceTitle={task.title}
              group={group}
              canEdit={canEditPlanning}
              showsName={groups.length > 1}
            />
            <RuleTasksWaiting
              taskNumber={task.number}
              group={group}
              canCreate={taskRights(task).canEdit}
            />
          </Fragment>
        ))}
        {steps.length === 0 && <p className="chain__empty">{t('chain.none')}</p>}
        {steps.length > 0 && (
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
                  menu={
                    step.planned === null ? ownMenu(step.followup) : ruleMenu(step.planned, true)
                  }
                />
              ) : (
                <ChainRuleItem
                  key={`${step.planned.group.automationId}-${step.planned.row.typeId}`}
                  taskNumber={task.number}
                  planned={step.planned}
                  name={step.planned.row.typeName}
                  canEdit={canEditPlanning}
                  menu={ruleMenu(step.planned)}
                />
              ),
            )}
          </ol>
        )}
        {isMainTask && (
          <AddStep
            task={task}
            groups={groups}
            own={canEditOwn ? own : null}
            rule={canEditPlanning ? rule : null}
          />
        )}
        {groups.length > 0 && planning && (
          <PlanningFoot planning={planning} createdByRule={createdByRule} />
        )}
      </div>
    </section>
  );
}

/** A step of the task's own chain: a menu while it is still to be created, in the latest round. */
function ownStepMenu(own: OwnStepEditing, followup: ChainFollowupResponse) {
  const isEditable = own.steps.some(
    (step) => step.typeId.toUpperCase() === followup.typeId.toUpperCase(),
  );
  if (followup.task !== null || followup.isTaskHidden === true || !isEditable) return null;
  if (followup.round !== own.latestRound) return null;
  return (
    <ChainStepMenu
      typeName={followup.typeName}
      isOngoing={followup.isOngoing}
      {...stepMoves(own.steps, followup.typeId)}
      canRemove
      mustKeepPerson={followup.plannedAssignee?.canUnassign === false}
      disabled={own.isSaving}
      onEdit={(edit) => own.edit(followup.typeId, edit)}
    />
  );
}

/**
 * A step a rule creates: a menu until the rule has created its task. Its own task, and a step the
 * task's own chain also lists, only Contínua.
 */
function ruleStepMenu(
  rule: RuleStepEditing,
  { group, row }: RuleCreatedRow,
  isInOwnChain: boolean,
) {
  if (group.createdTask !== null) return null;
  const steps = rule.stepsOf(group);
  return (
    <ChainStepMenu
      typeName={row.typeName}
      isOngoing={row.isOngoing}
      {...stepMoves(steps, row.typeId)}
      canRemove={row.role === 'followup' && !isInOwnChain}
      mustKeepPerson={row.plannedAssignee?.canUnassign === false}
      disabled={rule.isSaving}
      onEdit={(edit) => rule.edit(group, row.typeId, edit)}
    />
  );
}

/**
 * "+ Adicionar etapa": to the steps of the first rule that has not created its task yet, when a
 * rule acts on the task; else to the task's own chain. Nothing once every rule has created its
 * task, or for someone who may not change the chain.
 */
function AddStep({
  task,
  groups,
  own,
  rule,
  text,
}: {
  task: TaskResponse;
  groups: TaskPlanningResponse['groups'];
  own: OwnStepEditing | null;
  rule: RuleStepEditing | null;
  /** The button's words, when not "Adicionar etapa". */
  text?: string;
}) {
  const ownTypeIds = task.chain.followups
    .filter((followup) => followup.round === (own?.latestRound ?? 1))
    .map((followup) => followup.typeId);
  if (groups.length > 0) {
    const group = groups.find((each) => each.createdTask === null);
    if (!rule || !group) return null;
    const typeIds = group.rows.map((row) => row.typeId);
    return (
      <AddChainStep
        takenTypeIds={[...typeIds, ...ownTypeIds]}
        stepCount={typeIds.length - 1}
        disabled={rule.isSaving}
        onAdd={(typeId) => rule.edit(group, typeId, { kind: 'add' })}
      />
    );
  }
  if (!own) return null;
  return (
    <AddChainStep
      takenTypeIds={ownTypeIds}
      stepCount={ownTypeIds.length}
      disabled={own.isSaving}
      text={text}
      onAdd={(typeId) => own.edit(typeId, { kind: 'add' })}
    />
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
