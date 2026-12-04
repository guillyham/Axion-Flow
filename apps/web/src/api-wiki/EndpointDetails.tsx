// One operation: readable request documentation beside a ready-to-copy cURL example.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Endpoint } from './openApi.js';
import { requestExample, curlExample } from './requestExamples.js';
import { CodeExample } from './CodeExample.js';
import { SchemaDetails } from './SchemaDetails.js';
import { schemaType } from './schemaExamples.js';

function Parameters({ endpoint }: { endpoint: Endpoint }) {
  const { t } = useTranslation();
  if (!endpoint.parameters?.length) return null;
  return (
    <section aria-label={t('apiWiki.parameters')}>
      <h3>{t('apiWiki.parameters')}</h3>
      <div className="api-wiki__table-scroll">
        <table>
          <thead>
            <tr>
              <th>{t('apiWiki.name')}</th>
              <th>{t('apiWiki.location')}</th>
              <th>{t('apiWiki.required')}</th>
              <th>{t('apiWiki.type')}</th>
            </tr>
          </thead>
          <tbody>
            {endpoint.parameters.map((parameter) => (
              <tr key={`${parameter.in}:${parameter.name}`}>
                <th scope="row">
                  <code>{parameter.name}</code>
                </th>
                <td>
                  <code>{parameter.in}</code>
                </td>
                <td>{t(parameter.required ? 'apiWiki.yes' : 'apiWiki.no')}</td>
                <td>
                  <span className="api-wiki__type">
                    {schemaType(parameter.schema, endpoint.schemas)}
                  </span>
                  {parameter.description && <p>{parameter.description}</p>}
                  {parameter.schema !== undefined && (
                    <details className="api-wiki__parameter-schema">
                      <summary>{t('apiWiki.constraints')}</summary>
                      <pre>
                        <code>{JSON.stringify(parameter.schema, null, 2)}</code>
                      </pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Responses({ endpoint }: { endpoint: Endpoint }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('apiWiki.responses')}>
      <h3>{t('apiWiki.responses')}</h3>
      {Object.entries(endpoint.responses ?? {}).map(([status, response]) => (
        <details key={status} className="api-wiki__response">
          <summary>
            <code
              className={`api-wiki__status ${status.startsWith('2') ? 'api-wiki__status--success' : ''}`}
            >
              {status}
            </code>{' '}
            {response.description && response.description !== 'Default Response'
              ? response.description
              : t(`apiWiki.responseStatus.${status}`, { defaultValue: t('apiWiki.responses') })}
          </summary>
          {Object.entries(response.content ?? {}).map(([contentType, content]) => (
            <div key={contentType}>
              <h4>
                <code>{contentType}</code>
              </h4>
              <SchemaDetails schema={content.schema} schemas={endpoint.schemas} example />
            </div>
          ))}
          {!response.content && <p>{t('apiWiki.noBody')}</p>}
        </details>
      ))}
    </section>
  );
}

export function EndpointDetails({ endpoint }: { endpoint: Endpoint }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const example = requestExample(endpoint);
  return (
    <details className="api-wiki__endpoint" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="api-wiki__method" data-method={endpoint.method}>
          {endpoint.method.toUpperCase()}
        </span>
        <code>{endpoint.path}</code>
        {endpoint.summary && (
          <span className="api-wiki__operation-summary">{endpoint.summary}</span>
        )}
        {endpoint.deprecated && <span>{t('apiWiki.deprecated')}</span>}
      </summary>
      {open && (
        <div className="api-wiki__endpoint-body">
          <div className="api-wiki__operation-meta">
            <span>{t(`apiWiki.authMode.${example.auth}`)}</span>
            {endpoint.description && <p>{endpoint.description}</p>}
          </div>
          <div className="api-wiki__operation-grid">
            <div className="api-wiki__operation-docs">
              <Parameters endpoint={endpoint} />
              {endpoint.requestBody && (
                <section aria-label={t('apiWiki.requestBody')}>
                  <h3>{t('apiWiki.requestBody')}</h3>
                  <p>
                    {t(
                      endpoint.requestBody.required
                        ? 'apiWiki.bodyRequired'
                        : 'apiWiki.bodyOptional',
                    )}
                  </p>
                  {Object.entries(endpoint.requestBody.content ?? {}).map(
                    ([contentType, content]) => (
                      <div key={contentType}>
                        <h4>
                          <code>{contentType}</code>
                        </h4>
                        <SchemaDetails schema={content.schema} schemas={endpoint.schemas} />
                      </div>
                    ),
                  )}
                </section>
              )}
              <Responses endpoint={endpoint} />
            </div>
            <section className="api-wiki__call" aria-label={t('apiWiki.callExample')}>
              <h3>{t('apiWiki.callExample')}</h3>
              <p>{t('apiWiki.exampleHint')}</p>
              <CodeExample label="cURL" value={curlExample(example)} />
              {example.body?.kind === 'json' && (
                <CodeExample
                  label={t('apiWiki.jsonExample')}
                  value={JSON.stringify(example.body.value, null, 2)}
                  json
                />
              )}
              {example.body?.kind === 'formdata' && <p>{t('apiWiki.fileHint')}</p>}
            </section>
          </div>
        </div>
      )}
    </details>
  );
}
