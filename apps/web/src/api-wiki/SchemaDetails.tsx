// Human-readable field/type tables lead; complete JSON schemas remain available on demand.
import { useTranslation } from 'react-i18next';
import type { Schema } from './openApi.js';
import { resolveSchema, schemaExample, schemaType } from './schemaExamples.js';
import { CodeExample } from './CodeExample.js';

export function SchemaDetails({
  schema,
  schemas,
  example = false,
}: {
  schema: Schema | undefined;
  schemas?: Record<string, Schema>;
  example?: boolean;
}) {
  const { t } = useTranslation();
  if (schema === undefined) return null;
  const value = resolveSchema(schema, schemas);
  const fields = Object.entries((value.properties ?? {}) as Record<string, Schema>);
  const required = (value.required ?? []) as string[];
  return (
    <div className="api-wiki__schema-details">
      {fields.length > 0 && (
        <div className="api-wiki__table-scroll api-wiki__field-table">
          <table>
            <thead>
              <tr>
                <th>{t('apiWiki.name')}</th>
                <th>{t('apiWiki.type')}</th>
                <th>{t('apiWiki.required')}</th>
                <th>{t('apiWiki.description')}</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(([name, property]) => {
                const field = resolveSchema(property, schemas);
                return (
                  <tr key={name}>
                    <th scope="row">
                      <code>{name}</code>
                    </th>
                    <td>
                      <span className="api-wiki__type">{schemaType(property, schemas)}</span>
                    </td>
                    <td>
                      <span
                        className={
                          required.includes(name) ? 'api-wiki__required' : 'api-wiki__optional'
                        }
                      >
                        {t(required.includes(name) ? 'apiWiki.yes' : 'apiWiki.no')}
                      </span>
                    </td>
                    <td>
                      {typeof field.description === 'string' && <p>{field.description}</p>}
                      {Array.isArray(field.enum) && (
                        <code>{field.enum.map(String).join(' | ')}</code>
                      )}
                      {typeof field.format === 'string' && <code>{field.format}</code>}
                      {(field.minLength !== undefined || field.maxLength !== undefined) && (
                        <span>
                          {t('apiWiki.characters', {
                            min: field.minLength ?? 0,
                            max: field.maxLength ?? '∞',
                          })}
                        </span>
                      )}
                      {(field.minimum !== undefined || field.exclusiveMinimum !== undefined) && (
                        <span>
                          {field.exclusiveMinimum !== undefined ? '>' : '≥'}{' '}
                          {String(field.exclusiveMinimum ?? field.minimum)}
                        </span>
                      )}
                      {field.maximum !== undefined && <span>≤ {String(field.maximum)}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {fields.length === 0 && (
        <p>
          <span className="api-wiki__type">{schemaType(schema, schemas)}</span>
        </p>
      )}
      {example && (
        <CodeExample
          label={t('apiWiki.responseExample')}
          value={JSON.stringify(schemaExample(schema, 'response', schemas), null, 2)}
          json
        />
      )}
      <details className="api-wiki__raw-schema">
        <summary>{t('apiWiki.rawSchema')}</summary>
        <pre className="api-wiki__schema">
          <code>{JSON.stringify(schema, null, 2)}</code>
        </pre>
      </details>
    </div>
  );
}
