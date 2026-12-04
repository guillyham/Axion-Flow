// Beside the editor: every report view the reporting role can read, with its columns and types,
// as the server lists them, and the link to the data dictionary that says what each one means.
import type { CustomReportViews } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { DATA_DICTIONARY_URL } from './links.js';

export function ViewDictionary({ views }: { views: CustomReportViews['views'] | null }) {
  const { t } = useTranslation();
  return (
    <aside className="custom-report__dictionary" aria-label={t('reports.custom.dictionary')}>
      <h2 className="custom-report__subtitle">{t('reports.custom.dictionary')}</h2>
      <p>
        {t('reports.custom.dictionaryHint')}{' '}
        <a href={DATA_DICTIONARY_URL} target="_blank" rel="noreferrer">
          {t('reports.custom.dictionaryLink')}
        </a>
      </p>
      {views === null ? (
        <p className="custom-report__muted">{t('reports.custom.dictionaryUnavailable')}</p>
      ) : (
        <ul className="custom-report__views">
          {views.map((view) => (
            <li key={view.name}>
              <details>
                <summary>
                  <code>{view.name}</code>{' '}
                  <span className="custom-report__muted">
                    {t('reports.custom.columns', { count: view.columns.length })}
                  </span>
                </summary>
                <ul className="custom-report__columns">
                  {view.columns.map((column) => (
                    <li key={column.name}>
                      <code>{column.name}</code>{' '}
                      <span className="custom-report__muted">{column.type}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
