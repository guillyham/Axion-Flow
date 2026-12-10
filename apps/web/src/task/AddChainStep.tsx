// "+ Adicionar etapa" under Tarefas encadeadas (owner, 2026-12-10): a searchable list of the
// company's task types, opening downward as every select does; the type picked becomes a step at
// the end of the list, for this task only, and the ⋯ menu moves it into place. Types already in
// the chain, and hidden ones, are left out. Its '?' says what adding changes and what it does not.
import { MAX_TASK_FOLLOWUPS } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { PlusSmall } from '../components/icons.js';
import { SearchPicker } from '../components/SearchPicker.js';
import { taskTypesQuery } from '../queries.js';
import { addableTypes } from './chainStepEdits.js';

export function AddChainStep({
  takenTypeIds,
  stepCount,
  disabled,
  text,
  onAdd,
}: {
  /** Types already in the chain (and the rule's own task): not offered again. */
  takenTypeIds: readonly string[];
  /** How many steps the chain has after its main task; none is added past the most it may have. */
  stepCount: number;
  disabled: boolean;
  /** The button's words; "Adicionar etapa" by default. */
  text?: string | undefined;
  onAdd: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  const types = useQuery(taskTypesQuery);
  const visible = (types.data ?? []).filter((type) => !type.isHidden);
  const options = addableTypes(visible, takenTypeIds);
  if (stepCount >= MAX_TASK_FOLLOWUPS || options.length === 0) return null;

  return (
    <div className="chain__add">
      <SearchPicker
        label={t('chain.stepType')}
        iconButton={{
          label: t('chain.addStepLabel'),
          icon: (
            <>
              <PlusSmall />
              {text ?? t('chain.addStep')}
            </>
          ),
        }}
        sections={[{ heading: null, options }]}
        chosenId={null}
        placeholder={t('chain.stepType')}
        searchPlaceholder={t('picker.search')}
        disabled={disabled}
        onPick={onAdd}
      />
      <HelpTip field={t('chain.addStep')} text={t('chain.addStepHelp')} />
    </div>
  );
}
