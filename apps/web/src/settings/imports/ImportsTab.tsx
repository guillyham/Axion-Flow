// Configurações › Importar (owner request 2026-12-07): bringing a company's data over from another
// system, in the app instead of on the command line. Administrators only (settings/permissions.ts;
// the server answers 404 to everyone else).
//
// The tab lists the systems it imports from; Runrun.it is the only one today, and the owner plans
// more, so each opens its own screen in place of the list, with "← Importar" to come back (settings
// open as modals, items in place, never a modal over the panel).
import { importSources, type ImportSource } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Download } from '../../components/icons.js';
import { currentImportQuery } from '../../queries.js';
import { SectionHeader } from '../SectionHeader.js';
import { RunrunitImport } from './RunrunitImport.js';
import './imports.css';

export function ImportsTab() {
  const { t } = useTranslation();
  const [source, setSource] = useState<ImportSource | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const current = useQuery(currentImportQuery);
  const run = current.data?.run ?? null;
  const goingSource = run?.status === 'running' || run?.status === 'stopping' ? run.source : null;

  if (source === 'runrunit') {
    return (
      <RunrunitImport
        onBack={() => {
          setSource(null);
          // The list comes back on the next render: give its button the focus then.
          requestAnimationFrame(() => opener.current?.focus());
        }}
      />
    );
  }

  return (
    <div className="settings-list imports">
      <SectionHeader title={t('settings.tabs.imports')} help={t('settings.imports.hint')} />
      <ul className="imports-sources" aria-label={t('settings.imports.sourcesLabel')}>
        {importSources.map((each) => (
          <li key={each}>
            <button
              type="button"
              className="imports-source"
              ref={(element) => {
                if (element && each === 'runrunit') opener.current = element;
              }}
              onClick={() => setSource(each)}
            >
              <span className="imports-source__icon" aria-hidden="true">
                <Download />
              </span>
              <span className="imports-source__text">
                <span className="imports-source__name">
                  {t(`settings.imports.sources.${each}.name`)}
                </span>
                <span className="imports-source__description">
                  {t(`settings.imports.sources.${each}.description`)}
                </span>
              </span>
              {goingSource === each && (
                <span className="imports-source__badge">{t('settings.imports.running')}</span>
              )}
              <ChevronRight />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
