// Shared sprint toggle and date fields for creation (Novo quadro) and later configuration
// (Configurações › Geral). One row (owner request 2026-12-03): "Este quadro é um sprint" with a
// "?" holding what a sprint needs, then Início and Fim beside it.
import { useTranslation } from 'react-i18next';
import { Toggle } from '../components/Toggle.js';
import { HelpButton } from '../settings/SectionHeader.js';
import { sprintDatesInOrder } from './boardListRules.js';

export type SprintDraft = { isSprint: boolean; startsOn: string; endsOn: string };

export function canSaveSprint(value: SprintDraft): boolean {
  return (
    sprintDatesInOrder(value.startsOn, value.endsOn) &&
    (!value.isSprint || (value.startsOn !== '' && value.endsOn !== ''))
  );
}

export function SprintFields({
  value,
  onChange,
  alwaysShowDates = false,
}: {
  value: SprintDraft;
  onChange: (value: SprintDraft) => void;
  alwaysShowDates?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="board-sprint-fields">
      <div className="board-sprint-fields__row">
        <div className="board-sprint-fields__switch">
          <Toggle
            checked={value.isSprint}
            onChange={(isSprint) => onChange({ ...value, isSprint })}
          >
            {t('capacity.enable')}
          </Toggle>
          <HelpButton topic={t('capacity.helpTopic')}>{t('capacity.datesRequired')}</HelpButton>
        </div>
        {(value.isSprint || alwaysShowDates) && (
          <>
            <label className="form-field">
              {t('boardList.sprintDates.startsOn')}
              <input
                className="input"
                type="date"
                required={value.isSprint}
                value={value.startsOn}
                onChange={(event) => onChange({ ...value, startsOn: event.target.value })}
              />
            </label>
            <label className="form-field">
              {t('boardList.sprintDates.endsOn')}
              <input
                className="input"
                type="date"
                required={value.isSprint}
                value={value.endsOn}
                min={value.startsOn || undefined}
                onChange={(event) => onChange({ ...value, endsOn: event.target.value })}
              />
            </label>
          </>
        )}
      </div>
      {!sprintDatesInOrder(value.startsOn, value.endsOn) && (
        <p className="error-text" role="alert">
          {t('boardList.sprintDates.endBeforeStart')}
        </p>
      )}
    </div>
  );
}
