// Integration basics. Examples contain placeholders only; opening the wiki never reads credentials.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MyProfileDialog } from '../profile/MyProfileDialog.js';
import { McpGuide } from './McpGuide.js';
import { CodeExample } from './CodeExample.js';

export function ApiGuide() {
  const { t } = useTranslation();
  const [profileOpen, setProfileOpen] = useState(false);
  const baseUrl = 'http://[sua url]/api/v1';
  const headers = `  --header 'App-Key: <APP_KEY>' \\\n  --header 'User-Token: <USER_TOKEN>'`;
  return (
    <>
      <section id="api-start" className="api-wiki__panel" aria-labelledby="api-start-title">
        <h2 id="api-start-title">{t('apiWiki.start')}</h2>
        <p>{t('apiWiki.startText')}</p>
        <h3>{t('apiWiki.baseUrl')}</h3>
        <CodeExample value={baseUrl} />
        <p>{t('apiWiki.baseUrlHint')}</p>
        <p>{t('apiWiki.formats')}</p>
        <p>{t('apiWiki.compatibility')}</p>
      </section>
      <section id="api-authentication" className="api-wiki__panel" aria-labelledby="api-auth-title">
        <h2 id="api-auth-title">{t('apiWiki.authentication')}</h2>
        <ol>
          <li>{t('apiWiki.authSteps.profile')}</li>
          <li>{t('apiWiki.authSteps.headers')}</li>
          <li>{t('apiWiki.authSteps.access')}</li>
        </ol>
        <button className="button" type="button" onClick={() => setProfileOpen(true)}>
          {t('apiWiki.openProfile')}
        </button>
        <h3>{t('apiWiki.firstRequest')}</h3>
        <CodeExample value={`curl --request GET '${baseUrl}/tasks?limit=10' \\\n${headers}`} />
        <p>{t('apiWiki.credentialsHint')}</p>
        <h3>{t('apiWiki.otherAuth')}</h3>
        <p>{t('apiWiki.otherAuthText')}</p>
        <CodeExample
          value={`curl --request GET '${baseUrl}/tasks?limit=10' \\\n  --header 'Authorization: Bearer <API_TOKEN>'`}
        />
        <p>{t('apiWiki.authPrecedence')}</p>
      </section>
      <section
        id="api-pagination"
        className="api-wiki__panel"
        aria-labelledby="api-pagination-title"
      >
        <h2 id="api-pagination-title">{t('apiWiki.pagination')}</h2>
        <p>{t('apiWiki.paginationText')}</p>
        <CodeExample value={JSON.stringify({ items: [], nextCursor: null }, null, 2)} />
        <p>{t('apiWiki.paginationNext')}</p>
        <p>{t('apiWiki.endpointRules')}</p>
      </section>
      <section id="api-capacity" className="api-wiki__panel" aria-labelledby="api-capacity-title">
        <h2 id="api-capacity-title">{t('capacity.apiTitle')}</h2>
        <p>{t('capacity.apiHint')}</p>
        <CodeExample
          value={`curl --request GET '${baseUrl}/boards/<BOARD_ID>/capacity' \\\n${headers}`}
        />
        <CodeExample
          value={`curl --request GET '${baseUrl}/users/<USER_ID>/capacity' \\\n${headers}`}
        />
        <p>{t('capacity.apiTypes')}</p>
        <CodeExample
          value={`curl --request PUT '${baseUrl}/teams/<TEAM_ID>/task-types' \\\n${headers} \\\n  --header 'Content-Type: application/json' \\\n  --data '{"taskTypeIds":["<TASK_TYPE_ID>"]}'`}
        />
      </section>
      <McpGuide />
      <section id="api-errors" className="api-wiki__panel" aria-labelledby="api-errors-title">
        <h2 id="api-errors-title">{t('apiWiki.errors')}</h2>
        <p>{t('apiWiki.errorsText')}</p>
        <CodeExample
          value={JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }, null, 2)}
        />
        <dl className="api-wiki__errors">
          {['400', '401', '403', '404', '409', '429', '500'].map((status) => (
            <div key={status}>
              <dt>
                <code>{status}</code>
              </dt>
              <dd>{t(`apiWiki.status.${status}`)}</dd>
            </div>
          ))}
        </dl>
        <p>{t('apiWiki.concurrency')}</p>
      </section>
      {profileOpen && <MyProfileDialog onClose={() => setProfileOpen(false)} />}
    </>
  );
}
