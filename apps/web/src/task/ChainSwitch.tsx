// The switch at the right end of the Tarefas encadeadas heading (owner, 2026-12-10: "a toggle right
// there to enable or disable the generation of the nested tasks in 1 command, default is on").
// It is the main task's: off, delivering it neither offers nor creates its chain's tasks, and a
// "Criar em outro quadro" rule creates nothing from it; the steps stay as they were for when it is
// turned on again. Whoever may not edit the task sees it, greyed out. It carries no words: the line
// under the heading says whether the chain is on (ChainPanel.tsx), and hovering it says too.
import type { TaskResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { HelpTip } from '../components/HelpTip.js';
import { Toggle } from '../components/Toggle.js';
import { keys } from '../queries.js';

/** Saving the switch; `isOn` is the value being saved while it is on its way, so it shows at once. */
export function useChainSwitch(task: TaskResponse) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (isEnabled: boolean) => api.setChainEnabled(task.number, isEnabled),
    onSettled: () => client.invalidateQueries({ queryKey: keys.task(task.number) }),
  });
  return {
    isOn: save.isPending ? save.variables : task.chain.isEnabled,
    isSaving: save.isPending,
    turn: (isOn: boolean) => save.mutate(isOn),
  };
}

export type ChainSwitchState = ReturnType<typeof useChainSwitch>;

export function ChainSwitch({ state, canEdit }: { state: ChainSwitchState; canEdit: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="chain__switch">
      <Toggle
        checked={state.isOn}
        disabled={!canEdit || state.isSaving}
        ariaLabel={t('chain.switchLabel')}
        title={state.isOn ? t('chain.switchOn') : t('chain.switchOff')}
        onChange={state.turn}
      />
      <HelpTip field={t('chain.title')} text={t('chain.switchHelp')} />
    </span>
  );
}
