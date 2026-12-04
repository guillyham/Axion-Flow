// Export only the generated contract and illustrative variables, never account credentials.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiDocumentQuery } from './apiDocument.js';
import { postmanCollection } from './postmanCollection.js';

export function ExportCollection() {
  const { t } = useTranslation();
  const document = useQuery(apiDocumentQuery);
  const [failed, setFailed] = useState(false);
  const exportFile = () => {
    if (!document.data) return;
    setFailed(false);
    try {
      const collection = postmanCollection(
        document.data,
        (name) => t(`apiWiki.resources.${name}`, { defaultValue: name }),
        t('apiWiki.collectionInstructions'),
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(collection, null, 2)], { type: 'application/json' }),
      );
      const link = window.document.createElement('a');
      link.href = url;
      link.download = 'project-rr-api.postman_collection.json';
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="api-wiki__export">
      <button
        className="button"
        type="button"
        disabled={!document.data}
        title={document.data ? t('apiWiki.collectionHint') : t('apiWiki.loading')}
        onClick={exportFile}
      >
        {t('apiWiki.exportCollection')}{' '}
        <span className="api-wiki__export-format">Postman v2.1</span>
      </button>
      {failed && <span role="alert">{t('apiWiki.exportError')}</span>}
    </div>
  );
}
