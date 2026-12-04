// A failed Testar or Executar: the database's own message, and for a SQL error the line and
// column it points at, counted in the SQL as the person wrote it.
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api.js';

/** PostgreSQL's position (characters from 1) as a line and column of `sql`. */
export function lineAndColumn(sql: string, position: number): { line: number; column: number } {
  const before = [...sql].slice(0, position - 1).join('');
  const lines = before.split('\n');
  return { line: lines.length, column: [...(lines.at(-1) ?? '')].length + 1 };
}

function positionOf(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== 'report_query_failed') return null;
  const details = error.details as { position?: unknown } | undefined;
  return typeof details?.position === 'number' ? details.position : null;
}

export function QueryError({ error, sql }: { error: Error; sql: string }) {
  const { t } = useTranslation();
  const position = positionOf(error);
  const place = position === null ? null : lineAndColumn(sql, position);
  return (
    <div className="error-text custom-report__error" role="alert">
      <p>{error.message}</p>
      {place && <p>{t('reports.custom.queryFailedAt', place)}</p>}
    </div>
  );
}
