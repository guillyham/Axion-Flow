// The signed-in API wiki lives under Empresa, with a guide and the generated route reference.
import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { meQuery } from '../queries.js';
import { ApiGuide } from './ApiGuide.js';
import { ApiReference } from './ApiReference.js';
import { ExportCollection } from './ExportCollection.js';

export function ApiWikiScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const sections = [
    ['api-start', 'start'],
    ['api-authentication', 'authentication'],
    ['api-pagination', 'pagination'],
    ['api-capacity', 'sprintCapacity'],
    ['api-mcp', 'mcp.title'],
    ['api-errors', 'errors'],
    ['api-reference', 'reference'],
  ];
  return (
    <AppShell me={me}>
      <main className="page api-wiki">
        <header className="api-wiki__header">
          <div>
            <span className="api-wiki__eyebrow">API / v1</span>
            <h1>{t('apiWiki.title')}</h1>
            <p>{t('apiWiki.subtitle')}</p>
          </div>
          <div className="api-wiki__links">
            <ExportCollection />
            <a
              className="button button--outline"
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
            >
              {t('apiWiki.openApi')}
            </a>
            <a
              className="button button--outline"
              href="/api/docs/"
              target="_blank"
              rel="noreferrer"
            >
              {t('apiWiki.swagger')}
            </a>
          </div>
        </header>
        <div className="api-wiki__layout">
          <nav className="api-wiki__nav" aria-label={t('apiWiki.navigation')}>
            <span className="api-wiki__nav-title">{t('apiWiki.onThisPage')}</span>
            {sections.map(([id, key]) => (
              <a key={id} href={`#${id}`}>
                {t(`apiWiki.${key}`)}
              </a>
            ))}
          </nav>
          <div className="api-wiki__content">
            <ApiGuide />
            <ApiReference />
          </div>
        </div>
      </main>
    </AppShell>
  );
}
