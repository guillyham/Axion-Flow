// The teams a board is open to, as chips (Configurações › Acesso, and Novo quadro's second step;
// owner choice B3, 2026-12-03): a chosen team's people see the board. Which teams are offered, and
// which can be taken off, is `teamChoices`: a locked team takes no new board, an archived one is
// shown only while the board still has it.
import type { TeamResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ChipPicker, type Chip } from '../components/ChipPicker.js';
import { teamChoices, type TeamChoice } from './boardListRules.js';

export function TeamChips({
  teams,
  chosenIds,
  onAdd,
  onRemove,
  disabled = false,
}: {
  teams: readonly TeamResponse[];
  chosenIds: readonly string[];
  onAdd: (teamId: string) => void;
  onRemove: (teamId: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const choices = teamChoices(teams, chosenIds);
  const chips = choices.filter((choice) => choice.isTicked).map((choice) => teamChip(choice, t));
  const options = choices
    .filter((choice) => !choice.isTicked && choice.canToggle)
    .map(({ team }) => ({ id: team.id, name: team.name }));

  return (
    <ChipPicker
      label={t('boardList.teams.label')}
      hint={t('boardList.teams.hint')}
      chips={chips}
      options={options}
      addLabel={t('boardList.teams.add')}
      addText={t('boardList.teams.addShort')}
      removeLabel={(chip) => t('boardList.teams.remove', { name: chip.name })}
      emptyText={teams.length === 0 ? t('boardList.teams.none') : t('boardList.teams.noneChosen')}
      disabled={disabled}
      onAdd={onAdd}
      onRemove={onRemove}
    />
  );
}

function teamChip({ team }: TeamChoice, t: TFunction): Chip {
  let note: string | undefined;
  if (team.isArchived) note = t('boardList.teams.archived');
  else if (team.isLocked) note = t('boardList.teams.locked');
  return { id: team.id, name: team.name, note, canRemove: true };
}
