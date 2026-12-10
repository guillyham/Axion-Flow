// What a part of the Configurações panel shows while its data loads, or when it could not be read.
// A section that is a list (SettingsList.tsx) draws its own title, search and headings with
// placeholder rows; this is for the other parts (E-mail, Importar, Feriados, a person's Jornada,
// Férias e folgas, the integrations' lists): placeholder rows in a list's box, in their place,
// instead of a bare "Carregando…" (owner request 2026-12-10), from components/LoadingPlaceholder.tsx.
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder, PLACEHOLDER_ROWS } from '../components/LoadingPlaceholder.js';

export function TabState({
  error,
  rows = PLACEHOLDER_ROWS,
}: {
  error: Error | null;
  /** How many placeholder rows; fewer for a part that shows a line or two. */
  rows?: number;
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  return <LoadingPlaceholder rows={rows} />;
}
