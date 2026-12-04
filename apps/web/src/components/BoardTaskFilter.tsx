// The board's saved scope filter, displayed in the shared sidebar.
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../preferences.js';

/** "Todas / Só as minhas": the person's `onlyMyTasks` preference, saved at once. */
export function BoardTaskFilter() {
  const { t } = useTranslation();
  const { preferences, update } = usePreferences();
  const choose = (onlyMyTasks: boolean) => update({ onlyMyTasks }, { immediate: true });
  return (
    <div className="segmented" role="group" aria-label={t('tabs.taskFilter')}>
      <button
        type="button"
        className="segmented__option"
        aria-pressed={!preferences.onlyMyTasks}
        onClick={() => choose(false)}
      >
        {t('tabs.allTasks')}
      </button>
      <button
        type="button"
        className="segmented__option"
        aria-pressed={preferences.onlyMyTasks}
        onClick={() => choose(true)}
      >
        {t('tabs.myTasks')}
      </button>
    </div>
  );
}
