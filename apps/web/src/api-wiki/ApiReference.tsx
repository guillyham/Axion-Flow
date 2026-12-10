// Search the generated contract; operation documentation and call examples are rendered on demand.
// Método HTTP and Recurso are searchable lists (SelectField; owner rule 2026-12-08).
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { SelectField } from '../components/SelectField.js';
import { apiDocumentQuery } from './apiDocument.js';
import { EndpointDetails } from './EndpointDetails.js';
import { endpointsFrom, filterEndpoints, HTTP_METHODS } from './openApi.js';

export function ApiReference() {
  const { t } = useTranslation();
  const document = useQuery(apiDocumentQuery);
  const endpoints = useMemo(
    () => (document.data ? endpointsFrom(document.data) : []),
    [document.data],
  );
  const resources = [...new Set(endpoints.map((endpoint) => endpoint.resource))].sort();
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('');
  const [resource, setResource] = useState('');
  const filtered = filterEndpoints(endpoints, search, method, resource);
  // Only the methods the contract uses, in HTTP_METHODS' order.
  const methodChoices = [
    { value: '', label: t('apiWiki.allMethods') },
    ...HTTP_METHODS.filter((item) => endpoints.some((endpoint) => endpoint.method === item)).map(
      (item) => ({ value: item, label: item.toUpperCase() }),
    ),
  ];
  const resourceChoices = [
    { value: '', label: t('apiWiki.allResources') },
    ...resources.map((item) => ({
      value: item,
      label: t(`apiWiki.resources.${item}`, { defaultValue: item }),
    })),
  ];
  return (
    <section id="api-reference" className="api-wiki__panel" aria-labelledby="api-reference-title">
      <h2 id="api-reference-title">{t('apiWiki.reference')}</h2>
      <p>{t('apiWiki.referenceText')}</p>
      <div className="api-wiki__filters">
        <label>
          {t('apiWiki.search')}
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="api-wiki__filter">
          <label htmlFor="api-wiki-method">{t('apiWiki.method')}</label>
          <SelectField
            id="api-wiki-method"
            label={t('apiWiki.method')}
            value={method}
            choices={methodChoices}
            onChange={setMethod}
          />
        </div>
        <div className="api-wiki__filter">
          <label htmlFor="api-wiki-resource">{t('apiWiki.resource')}</label>
          <SelectField
            id="api-wiki-resource"
            label={t('apiWiki.resource')}
            value={resource}
            choices={resourceChoices}
            onChange={setResource}
          />
        </div>
        <button
          className="button button--outline"
          type="button"
          onClick={() => {
            setSearch('');
            setMethod('');
            setResource('');
          }}
        >
          {t('apiWiki.clear')}
        </button>
      </div>
      {document.isPending && <LoadingPlaceholder rows={6} />}
      {document.isError && (
        <div role="alert">
          <p>{t('apiWiki.loadError')}</p>
          <button
            type="button"
            className="button"
            disabled={document.isFetching}
            onClick={() => void document.refetch()}
          >
            {t('apiWiki.retry')}
          </button>
        </div>
      )}
      {document.isSuccess && (
        <>
          <p role="status">
            {t('apiWiki.count', { count: filtered.length, total: endpoints.length })}
          </p>
          {filtered.length === 0 && <p>{t('apiWiki.noResults')}</p>}
          {resources.map((name) => {
            const operations = filtered.filter((endpoint) => endpoint.resource === name);
            if (!operations.length) return null;
            return (
              <div className="api-wiki__resource-group" key={name}>
                <h3 className="api-wiki__resource-title">
                  {t(`apiWiki.resources.${name}`, { defaultValue: name })}
                  <span>{operations.length}</span>
                </h3>
                {operations.map((endpoint) => (
                  <EndpointDetails
                    key={`${endpoint.method}:${endpoint.path}`}
                    endpoint={endpoint}
                  />
                ))}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
