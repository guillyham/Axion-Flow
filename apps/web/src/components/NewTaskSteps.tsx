// The steps of the new-task form's Fluxo column as a numbered thread (docs/design/new-task/
// new-task.html, frame 1): step 1 is this task, with its people, hours (Contínua beside them) and
// the Início and Entrega days; then, when the task follows the automation, each step of the board's
// chain for the type, with its title, person and hours; then the tasks a "Criar em outro quadro"
// rule will create, which get their person and hours later, in the task's Planejamento.
import type { TaskTypeResponse } from '@rr/shared';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { estimateChanges, formatEstimateInput, parseEstimate } from '../task/estimate.js';
import { DayChip } from '../task/DayChip.js';
import { HoursField } from '../time/HoursField.js';
import { AssigneesField } from './AssigneesField.js';
import type { NewTaskForm } from './newTaskForm.js';
import type { OtherBoardStep } from './newTaskFlowRules.js';
import { NewTaskStepPerson } from './NewTaskStepPerson.js';
import {
  defaultFollowupTitle,
  parseFollowupDuration,
  stepMinutes,
  type FollowupEdits,
  type RuleStep,
} from './ruleChain.js';
import { Toggle } from './Toggle.js';

type FormChange = (changes: Partial<NewTaskForm>) => void;

export function NewTaskSteps({
  form,
  onChange,
  boardId,
  types,
  chain,
  otherBoardSteps,
}: {
  form: NewTaskForm;
  onChange: FormChange;
  boardId: string;
  types: readonly TaskTypeResponse[];
  /** The chain's steps after this task; empty while the task does not follow the automation. */
  chain: readonly RuleStep[];
  otherBoardSteps: readonly OtherBoardStep[];
}) {
  const { t } = useTranslation();
  const isTest = (typeId: string | null) =>
    types.find((type) => type.id === typeId)?.workKind === 'test';
  const setEdits = (followupDetails: FollowupEdits) => onChange({ followupDetails });

  return (
    <ol className="flow-steps" aria-label={t('newTask.flow.steps')}>
      <ThisTaskStep form={form} onChange={onChange} isTest={isTest(form.typeId)} />
      {chain.map((step, index) => (
        <ChainStep
          key={step.typeId}
          number={index + 2}
          step={step}
          boardId={boardId}
          title={form.title}
          edits={form.followupDetails}
          isTest={isTest(step.typeId)}
          onEditsChange={setEdits}
        />
      ))}
      {otherBoardSteps.map((step, index) => (
        <OtherBoardStepItem key={step.key} number={chain.length + index + 2} step={step} />
      ))}
    </ol>
  );
}

/** One step: its number on the thread, then its card with the name and when it is created. */
function Step({
  number,
  kind,
  name,
  when,
  children,
}: {
  number: number;
  kind: 'this' | 'later' | 'other-board';
  name: string;
  when: string;
  children: ReactNode;
}) {
  return (
    <li className={`flow-step flow-step--${kind}`}>
      <span className="flow-step__node" aria-hidden="true">
        {number}
      </span>
      <div className="flow-step__card">
        <div className="flow-step__top">
          <span className="flow-step__name">{name}</span>
          <span className="flow-step__when">{when}</span>
        </div>
        {children}
      </div>
    </li>
  );
}

function TestApartNote() {
  const { t } = useTranslation();
  return <p className="flow-step__sub">{t('newTask.flow.testApart')}</p>;
}

function ThisTaskStep({
  form,
  onChange,
  isTest,
}: {
  form: NewTaskForm;
  onChange: FormChange;
  isTest: boolean;
}) {
  const { t } = useTranslation();
  const peopleLabelId = useId();
  const problemId = useId();
  const isInvalid = !form.isOngoing && parseEstimate(form.estimateText) === 'invalid';
  return (
    <Step number={1} kind="this" name={t('newTask.flow.thisTask')} when={t('newTask.flow.now')}>
      <span id={peopleLabelId} className="visually-hidden">
        {t('newTask.assignees')}
      </span>
      <div className="flow-step__row">
        <AssigneesField
          labelId={peopleLabelId}
          boardId={form.boardId}
          estimateMinutes={
            estimateChanges(form.estimateText, form.isOngoing)?.estimateMinutes ?? null
          }
          assigneeIds={form.assigneeIds}
          onChange={(assigneeIds) => onChange({ assigneeIds })}
        />
      </div>
      {/* Contínua beside the hours it stands in for, then the dates (owner's sketch, 2026-12-04). */}
      <div className="flow-step__row flow-step__row--wraps">
        <HoursField
          className="flow-step__hours"
          aria-label={t('estimate.label')}
          title={t('estimate.label')}
          placeholder={t('estimate.placeholder')}
          value={form.estimateText}
          disabled={form.isOngoing}
          data-empty={(!form.isOngoing && form.estimateText === '') || undefined}
          aria-invalid={isInvalid || undefined}
          aria-describedby={isInvalid ? problemId : undefined}
          onValueChange={(estimateText) => onChange({ estimateText, isOngoing: false })}
        />
        <Toggle
          className="flow-step__ongoing"
          checked={form.isOngoing}
          onChange={(isOngoing) => onChange({ estimateText: '', isOngoing })}
        >
          {t('newTask.flow.ongoing')}
        </Toggle>
        {/* Each date says which it is, empty or set: two bare calendars read the same (owner). */}
        <span className="flow-step__dates">
          <DayChip
            iso={form.desiredStartAt}
            field={t('taskScreen.desiredStart')}
            emptyText={t('taskScreen.noStart')}
            pickerLabel={t('newTask.pickStart')}
            variant="big"
            emptyCaption={t('newTask.flow.start')}
            setText={(day) => t('newTask.flow.startOn', { day })}
            onChange={(desiredStartAt) => onChange({ desiredStartAt })}
          />
          <DayChip
            iso={form.desiredDueAt}
            field={t('taskScreen.desiredDue')}
            emptyText={t('taskScreen.noDue')}
            pickerLabel={t('newTask.pickDue')}
            variant="big"
            emptyCaption={t('newTask.flow.due')}
            setText={(day) => t('newTask.flow.dueOn', { day })}
            onChange={(desiredDueAt) => onChange({ desiredDueAt })}
          />
        </span>
      </div>
      {isInvalid && (
        <span className="error-text" id={problemId}>
          {t('estimate.invalid')}
        </span>
      )}
      {isTest && <TestApartNote />}
    </Step>
  );
}

function ChainStep({
  number,
  step,
  boardId,
  title,
  edits,
  isTest,
  onEditsChange,
}: {
  number: number;
  step: RuleStep;
  boardId: string;
  /** This task's title, for the step's generated title. */
  title: string;
  edits: FollowupEdits;
  isTest: boolean;
  onEditsChange: (edits: FollowupEdits) => void;
}) {
  const { t } = useTranslation();
  const edit = edits[step.typeId];
  const change = (changes: FollowupEdits[string]) =>
    onEditsChange({ ...edits, [step.typeId]: { ...edit, ...changes } });
  const hoursText = edit?.durationText ?? formatEstimateInput(stepMinutes(step, {}));
  const isInvalid = parseFollowupDuration(edit?.durationText ?? '') === 'invalid';
  // An empty title box keeps the server's generated title, shown meanwhile as its placeholder.
  const generatedTitle = defaultFollowupTitle(
    step,
    title.trim() || t('newTask.flow.untitled'),
    t('newTask.flow.number'),
  );

  return (
    <Step
      number={number}
      kind="later"
      name={step.typeName}
      when={t('newTask.flow.after', { number: number - 1 })}
    >
      <input
        className="flow-step__title"
        aria-label={t('newTask.flow.stepTitle', { number })}
        maxLength={500}
        value={edit?.title ?? ''}
        placeholder={generatedTitle}
        onChange={(event) =>
          change({ title: event.target.value === '' ? undefined : event.target.value })
        }
      />
      <div className="flow-step__row">
        <NewTaskStepPerson
          boardId={boardId}
          typeName={step.typeName}
          personId={edit?.plannedAssigneeId ?? null}
          onPick={(plannedAssigneeId) => change({ plannedAssigneeId })}
        />
        <HoursField
          className="flow-step__hours"
          maxDigits={6}
          aria-label={t('newTask.flow.stepHours', { type: step.typeName })}
          title={t('newTask.flow.stepHours', { type: step.typeName })}
          placeholder={t('newTask.flow.emptyHours')}
          value={hoursText}
          data-empty={hoursText === '' || undefined}
          aria-invalid={isInvalid || undefined}
          onValueChange={(durationText) => change({ durationText })}
        />
      </div>
      {isInvalid && <span className="error-text">{t('estimate.invalid')}</span>}
      {isTest && <TestApartNote />}
    </Step>
  );
}

function OtherBoardStepItem({ number, step }: { number: number; step: OtherBoardStep }) {
  const { t } = useTranslation();
  const when =
    step.boardName === null
      ? t('newTask.flow.onOtherBoard')
      : t('newTask.flow.onBoard', { board: step.boardName });
  return (
    <Step number={number} kind="other-board" name={step.typeName} when={when}>
      <p className="flow-step__sub">
        {step.stageName === null
          ? t('newTask.flow.otherBoardAny')
          : t('newTask.flow.otherBoardWhen', { stage: step.stageName })}
      </p>
    </Step>
  );
}
