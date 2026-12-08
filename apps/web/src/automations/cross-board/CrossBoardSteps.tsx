// Steps 1 and 2 of a "Criar em outro quadro" rule (d-quadro-outros.html): Quando, the column of
// this board a task enters, in a searchable select (SelectField.tsx) ("movida por qualquer pessoa":
// board rules start on anyone's move), and Se, optionally one type, as a chip with its × or the
// dashed "+ Tipo".
import type { BoardStageResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Close } from '../../components/icons.js';
import { SelectField } from '../../components/SelectField.js';
import { AddByPicker } from '../personal/AddMenus.js';
import type { CrossBoardDraft } from './crossBoardDraft.js';
import type { CrossBoardNames } from './crossBoardText.js';

type Option = { id: string; name: string };

/** 1 Quando: "Uma tarefa entrar na coluna [Entregue] deste quadro, movida por qualquer pessoa". */
export function TriggerColumn({
  draft,
  stages,
  onChange,
}: {
  draft: CrossBoardDraft;
  stages: readonly BoardStageResponse[];
  onChange: (draft: CrossBoardDraft) => void;
}) {
  const { t } = useTranslation();
  const columnChoices = stages.map((stage) => ({ value: stage.id, label: stage.name }));
  return (
    <div className="personal-automations__params cross-board__params">
      <span className="personal-automations__chip cross-board__chip--when">
        {t('crossBoardAutomations.trigger.enters')}
      </span>
      <SelectField
        label={t('crossBoardAutomations.trigger.column')}
        value={draft.triggerStageId ?? ''}
        choices={columnChoices}
        placeholder={t('crossBoardAutomations.trigger.chooseColumn')}
        onChange={(stageId) => onChange({ ...draft, triggerStageId: stageId })}
        staysInScrollingArea
      />
      <span>{t('crossBoardAutomations.trigger.after')}</span>
    </div>
  );
}

/** 2 Se: "tipo é Especificação ✕", or "+ Tipo" to choose one. */
export function TypeCondition({
  draft,
  types,
  names,
  onChange,
}: {
  draft: CrossBoardDraft;
  types: readonly Option[];
  names: CrossBoardNames;
  onChange: (draft: CrossBoardDraft) => void;
}) {
  const { t } = useTranslation();
  if (draft.taskTypeId === null) {
    return (
      <div className="personal-automations__add-row">
        <AddByPicker
          text={t('crossBoardAutomations.condition.addType')}
          label={t('crossBoardAutomations.condition.addTypeLabel')}
          sections={[{ heading: null, options: [...types] }]}
          onPick={(taskTypeId) => onChange({ ...draft, taskTypeId })}
        />
      </div>
    );
  }
  const text = t('crossBoardAutomations.condition.type', {
    name: names.type(draft.taskTypeId) ?? '…',
  });
  const removeLabel = t('crossBoardAutomations.condition.remove', { condition: text });
  return (
    <ul className="personal-automations__chips" aria-label={t('personalAutomations.steps.if')}>
      <li className="personal-automations__chip personal-automations__chip--if">
        <span>{text}</span>
        <button
          type="button"
          className="personal-automations__chip-remove"
          aria-label={removeLabel}
          title={removeLabel}
          onClick={() => onChange({ ...draft, taskTypeId: null })}
        >
          <Close />
        </button>
      </li>
    </ul>
  );
}
