// The editor under a task in "Ajustar horas" (eu-adj.html): ADICIONAR or TIRAR hours, the EQUIPE
// and the ETAPA the time belongs to (stages grouped into open and delivered, §24), Cancelar and
// Adicionar/Tirar. Teams and the task's board stages are real. The hours box is an HoursField
// ("0830" shows "08:30"); Equipe and Etapa float over the scrolling task list, which would
// otherwise cut their lists off.
import type { StageResponse, TaskResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { meQuery } from '../queries.js';
import { HoursField } from '../time/HoursField.js';
import { parseHoursInput } from '../time/hoursInput.js';
import { ListPicker, plainGroups, type PickerGroup } from './ListPicker.js';
import { teamsQuery, useBoardDetails } from './queries.js';

const NO_TEAM = 'none';

export function AdjustEditor({
  task,
  mode,
  onCancel,
  onCommit,
}: {
  task: TaskResponse;
  mode: 'add' | 'remove';
  onCancel: () => void;
  onCommit: (change: { minutes: number; teamId: string | null; stageId: string | null }) => void;
}) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const teams = useQuery(teamsQuery).data ?? [];
  const board = useBoardDetails([task.boardId]).get(task.boardId);
  const myTeam = teams.find((team) => team.members.some((member) => member.userId === me.id));
  const [hours, setHours] = useState('');
  const [teamId, setTeamId] = useState<string | null>(null);
  const [stageId, setStageId] = useState(task.stageId);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const chosenTeam = teamId ?? myTeam?.id ?? NO_TEAM;

  const stageGroups = board ? groupStages(board.stages, t) : [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const minutes = parseHoursInput(hours);
    if (minutes === null || minutes === 'invalid') {
      setInvalid(true);
      return;
    }
    onCommit({ minutes, teamId: chosenTeam === NO_TEAM ? null : chosenTeam, stageId });
  };

  return (
    <form className="eu-adjust-editor" onSubmit={submit}>
      <label className="eu-adjust-editor__field">
        {t(mode === 'add' ? 'eu.adjust.addVerb' : 'eu.adjust.removeVerb')}
        <HoursField
          className="eu-adjust-editor__hours"
          value={hours}
          placeholder={t('eu.adjust.hoursPlaceholder')}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onValueChange={(text) => {
            setHours(text);
            setInvalid(false);
          }}
          autoFocus
        />
      </label>
      <div className="eu-adjust-editor__field">
        <span aria-hidden="true">{t('eu.adjust.team')}</span>
        <ListPicker
          label={t('eu.adjust.teamLabel')}
          value={chosenTeam}
          onChange={setTeamId}
          floating
          groups={plainGroups([
            { value: NO_TEAM, label: t('eu.adjust.noTeam') },
            ...teams.map((team) => ({ value: team.id, label: team.name })),
          ])}
        />
      </div>
      <div className="eu-adjust-editor__field">
        <span aria-hidden="true">{t('eu.adjust.stage')}</span>
        <ListPicker
          label={t('eu.adjust.stageLabel')}
          value={stageId}
          onChange={setStageId}
          groups={stageGroups}
          searchable
          floating
        />
      </div>
      <div className="eu-adjust-editor__actions">
        <button type="button" className="button button--ghost" onClick={onCancel}>
          {t('eu.adjust.cancel')}
        </button>
        <button type="submit" className="button">
          {t(mode === 'add' ? 'eu.adjust.addCommit' : 'eu.adjust.removeCommit')}
        </button>
      </div>
      {invalid && (
        <p id={errorId} className="eu-adjust-editor__error" role="alert">
          {t('eu.adjust.invalidHours')}
        </p>
      )}
    </form>
  );
}

/** The board's stages as the Etapa list groups them: open ones, then delivered ones (§24). */
function groupStages(stages: readonly StageResponse[], t: TFunction): PickerGroup<string>[] {
  const asOptions = (list: StageResponse[]) =>
    list.map((stage) => ({ value: stage.id, label: stage.name }));
  const open = stages.filter((stage) => stage.timeBehaviour !== 'done');
  const delivered = stages.filter((stage) => stage.timeBehaviour === 'done');
  return [
    { heading: t('eu.adjust.openStages', { count: open.length }), options: asOptions(open) },
    {
      heading: t('eu.adjust.doneStages', { count: delivered.length }),
      options: asOptions(delivered),
    },
  ];
}
