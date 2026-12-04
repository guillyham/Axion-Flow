// Configurações do quadro › Geral: everything about the board apart from its automations, in two
// sections (owner, 2026-12-03: "geral and acesso should be in one tab"):
// - Quadro: the name and the sprint (owner choice B3: the old "Datas do sprint" dialog moved here,
//   and a board can be renamed after it was made). The sprint's days are what "Gráficos do sprint"
//   covers (spec §16); a sprint needs both, an ordinary board may leave them empty and the charts
//   then infer the period from its tasks. Salvar, in the footer, saves this section.
// - Acesso: the board's teams and people (AccessPanel.tsx). Each change there is saved at once, as
//   before, so the section says so instead of waiting for Salvar.
// Each section shows only to who may change it (generalSections in boardSettingsRules.ts). The
// body scrolls between the dialog's header and the footer.
import type { BoardDetailResponse } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SprintFields } from '../board-list/SprintFields.js';
import { AccessPanel } from './AccessPanel.js';
import { generalSections } from './boardSettingsRules.js';
import { useBoardDetailsDraft } from './useBoardDetailsDraft.js';

export function GeneralPanel({
  board,
  onUnsavedChange,
}: {
  board: BoardDetailResponse;
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const sections = generalSections(board);
  const details = useBoardDetailsDraft(board, onUnsavedChange);
  const formId = useId();

  return (
    <>
      <div className="board-settings__body board-settings__body--sections">
        {sections.details && <DetailsSection formId={formId} details={details} />}
        {sections.access && <AccessSection board={board} />}
      </div>
      {sections.details && (
        <div className="modal__footer">
          <button type="submit" form={formId} className="button" disabled={!details.canSave}>
            {t('boardSettings.general.save')}
          </button>
        </div>
      )}
    </>
  );
}

function DetailsSection({
  formId,
  details,
}: {
  formId: string;
  details: ReturnType<typeof useBoardDetailsDraft>;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const { draft, setDraft, hasChanges, canSave, save } = details;

  return (
    <section className="board-settings__section" aria-labelledby={headingId}>
      <h3 className="board-settings__section-title" id={headingId}>
        {t('boardSettings.general.boardSection')}
      </h3>
      <form
        id={formId}
        className="board-settings__fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) save.mutate();
        }}
      >
        <label className="form-field">
          {t('boardList.new.name')}
          <input
            className="input"
            required
            maxLength={255}
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <SprintFields
          value={draft}
          alwaysShowDates
          onChange={(sprint) => setDraft({ ...draft, ...sprint })}
        />
        <p className="board-settings__hint">{t('boardList.sprintDates.explanation')}</p>
        {save.isError && (
          <p className="error-text" role="alert">
            {t('boardSettings.general.failed', { message: save.error.message })}
          </p>
        )}
        {save.isSuccess && !hasChanges && (
          <p className="board-settings__saved" role="status">
            {t('boardSettings.general.saved')}
          </p>
        )}
      </form>
    </section>
  );
}

function AccessSection({ board }: { board: BoardDetailResponse }) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section className="board-settings__section" aria-labelledby={headingId}>
      <div className="board-settings__section-head">
        <h3 className="board-settings__section-title" id={headingId}>
          {t('boardSettings.general.accessSection')}
        </h3>
        <p className="board-settings__hint">{t('boardSettings.general.accessHint')}</p>
      </div>
      <AccessPanel board={board} />
    </section>
  );
}
