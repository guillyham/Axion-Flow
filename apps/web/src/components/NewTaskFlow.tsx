// The new-task form's right column, Fluxo (docs/design/new-task/new-task.html, approved by the
// owner 2026-12-04): the form is built around the board's automations, and this task is the first
// step of the flow its type follows. Before a type, "Qual o trabalho?" (NewTaskTypeChooser). After:
// the switch that makes the task follow the board's chain rule (opt-in per task, owner 2026-11-29),
// where the rule comes from (in the (?) beside Fluxo, owner 2026-12-04), the steps (NewTaskSteps)
// and the hours Capacidade will count (NewTaskHours). Board admins open Automações over the form,
// from the link at the column's foot, which keeps everything typed.
import type {
  BoardAutomationResponse,
  BoardDetailResponse,
  ChainRuleResponse,
  TaskTypeResponse,
} from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useOpenBoardSettings } from '../board-settings/BoardSettingsDialog.js';
import { canOnBoard } from '../permissions/can.js';
import { HelpTip } from './HelpTip.js';
import { estimateChanges } from '../task/estimate.js';
import { Bolt } from './icons.js';
import { flowOfType, hoursSummary, otherBoardSteps } from './newTaskFlowRules.js';
import type { NewTaskForm } from './newTaskForm.js';
import { NewTaskHours } from './NewTaskHours.js';
import { NewTaskSteps } from './NewTaskSteps.js';
import { NewTaskTypeChooser } from './NewTaskTypeChooser.js';
import { chainOfType, stepMinutes } from './ruleChain.js';

export function NewTaskFlow({
  form,
  onChange,
  onTypeChange,
  types,
  rules,
  automations,
  board,
}: {
  form: NewTaskForm;
  onChange: (changes: Partial<NewTaskForm>) => void;
  onTypeChange: (typeId: string) => void;
  types: readonly TaskTypeResponse[];
  /** The board's chain rules and "Criar em outro quadro" rules; empty without a board. */
  rules: readonly ChainRuleResponse[];
  automations: readonly BoardAutomationResponse[];
  board: BoardDetailResponse | undefined;
}) {
  const { t } = useTranslation();
  const type = types.find((candidate) => candidate.id === form.typeId);

  if (!type) {
    const flows = new Map(types.map((each) => [each.id, flowOfType(each, rules, automations)]));
    return (
      <aside className="flow" aria-label={t('newTask.typeChooser.label')}>
        <NewTaskTypeChooser types={types} flows={flows} onPick={onTypeChange} />
      </aside>
    );
  }

  const ruleChain = chainOfType(rules, type.id);
  const hasRule = ruleChain.length > 0;
  const shownChain = form.usesChainRule ? ruleChain : [];
  const workKindOf = (typeId: string) => types.find((each) => each.id === typeId)?.workKind ?? null;
  const summary = hoursSummary({
    thisTask: {
      minutes: estimateChanges(form.estimateText, form.isOngoing)?.estimateMinutes ?? null,
      isOngoing: form.isOngoing,
      workKind: type.workKind,
    },
    steps: shownChain.map((step) => ({
      minutes: stepMinutes(step, form.followupDetails),
      workKind: workKindOf(step.typeId),
    })),
  });

  return (
    <aside className="flow" aria-label={t('newTask.flow.label')}>
      <div className="flow__head">
        <span className="flow__bolt" aria-hidden="true">
          <Bolt />
        </span>
        <h3 className="flow__title">{t('newTask.flow.title')}</h3>
        <HelpTip
          field={t('newTask.flow.title')}
          text={ruleExplanation(type.name, hasRule, board, t)}
        />
        <span className="flow__head-gap" />
        <FollowSwitch
          isOn={form.usesChainRule && hasRule}
          isDisabled={!hasRule}
          onChange={(usesChainRule) => onChange({ usesChainRule })}
        />
      </div>
      {hasRule && !form.usesChainRule && (
        <p className="flow__off">{t('newTask.flow.off', { count: ruleChain.length })}</p>
      )}
      <NewTaskSteps
        form={form}
        onChange={onChange}
        boardId={form.boardId ?? ''}
        types={types}
        chain={shownChain}
        otherBoardSteps={otherBoardSteps(type.id, automations, board?.stages ?? [])}
      />
      <NewTaskHours
        summary={summary}
        hasNextSteps={shownChain.length > 0}
        isSprint={board?.isSprint ?? false}
      />
      {board && canOnBoard(board, 'boards.manage_rules') && <OpenAutomations boardId={board.id} />}
    </aside>
  );
}

/** "Seguir a automação": off and disabled while the type has no chain on this board. */
function FollowSwitch({
  isOn,
  isDisabled,
  onChange,
}: {
  isOn: boolean;
  isDisabled: boolean;
  onChange: (isOn: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={isOn}
      aria-label={t('newTask.flow.follow')}
      title={t('newTask.flow.follow')}
      disabled={isDisabled}
      onClick={() => onChange(!isOn)}
    >
      <span className="switch__knob" aria-hidden="true" />
    </button>
  );
}

/**
 * Where the flow comes from: for those who may change it, "Ver em Automações" opens the board's
 * settings over the form, which stays open below with everything typed; saving a rule there
 * updates the flow here.
 */
/**
 * What the (?) beside Fluxo says: where the steps come from, and for someone who cannot change the
 * board's automations, who can.
 */
function ruleExplanation(
  typeName: string,
  hasRule: boolean,
  board: BoardDetailResponse | undefined,
  t: TFunction,
): string {
  const rule = hasRule ? t('newTask.flow.rule', { type: typeName }) : t('newTask.flow.noRule');
  if (!board || canOnBoard(board, 'boards.manage_rules')) return rule;
  return `${rule} ${t('newTask.flow.askAdmin')}`;
}

/** "Ver em Automações", for whoever has Regras do quadro: opens Automações over the form. */
function OpenAutomations({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const openSettings = useOpenBoardSettings();
  return (
    <button
      type="button"
      className="link-button flow__automations"
      aria-haspopup="dialog"
      onClick={() => openSettings(boardId, 'automations')}
    >
      {t('newTask.flow.openAutomations')}
    </button>
  );
}
