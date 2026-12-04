// The footer of a rule editor on the board's Automações, as in the Eu › Automações builder (owner
// request 2026-12-03): Apagar on the left for a saved rule; on the right what is unsaved (or just
// saved), Descartar and Salvar, the form's submit button.
import { useTranslation } from 'react-i18next';

/** Apagar on the left; the save state, Descartar and Salvar on the right, as in the builder. */
export function RuleFooter({
  isNew,
  isDirty,
  canSave,
  savedText,
  onDiscard,
  onDelete,
}: {
  isNew: boolean;
  isDirty: boolean;
  canSave: boolean;
  savedText: string;
  onDiscard: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <footer className="personal-automations__footer">
      {!isNew && (
        <button
          type="button"
          className="button button--ghost personal-automations__delete"
          onClick={onDelete}
        >
          {t('personalAutomations.footer.delete')}
        </button>
      )}
      <span className="personal-automations__spacer" />
      <span className="personal-automations__unsaved" role="status">
        {isDirty ? t('personalAutomations.footer.unsaved') : savedText}
      </span>
      <button
        type="button"
        className="button button--outline"
        disabled={!isDirty}
        onClick={onDiscard}
      >
        {t('personalAutomations.footer.discard')}
      </button>
      <button type="submit" className="button" disabled={!canSave}>
        {t('personalAutomations.footer.save')}
      </button>
    </footer>
  );
}
