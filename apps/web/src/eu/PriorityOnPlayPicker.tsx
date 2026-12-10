// "Ao dar play" next to Ordenar when Tarefas para mim is sorted Por prioridade or Por etapa (owner
// request 2026-12-10): the person's own `priorityOnPlay`, the same choice as in Meu perfil, saved
// at once. "Fica em primeiro": play puts the task first and it stays there after pause. "Volta ao
// lugar": it shows first only while its play runs. Por etapa ranks inside each stage, so there
// "first" is first in the task's own stage: the task never leaves its group.
import { PRIORITY_ON_PLAY_CHOICES } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Play } from '../components/icons.js';
import { usePreferences } from '../preferences.js';
import { ListPicker, plainGroups } from './ListPicker.js';

/** Whether the person's play puts a task first for good ("Fica em primeiro"). */
export function usePlayStaysFirst(): boolean {
  return usePreferences().preferences.priorityOnPlay === 'staysFirst';
}

export function PriorityOnPlayPicker() {
  const { t } = useTranslation();
  const preferences = usePreferences();
  return (
    <ListPicker
      className="eu-filters__on-play"
      label={t('eu.priorityOnPlay.label')}
      icon={<Play />}
      value={preferences.preferences.priorityOnPlay}
      onChange={(priorityOnPlay) => preferences.update({ priorityOnPlay }, { immediate: true })}
      groups={plainGroups(
        PRIORITY_ON_PLAY_CHOICES.map((value) => ({
          value,
          label: t(`eu.priorityOnPlay.${value}`),
        })),
      )}
    />
  );
}
