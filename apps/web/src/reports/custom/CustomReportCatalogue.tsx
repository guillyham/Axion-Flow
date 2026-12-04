// What Relatórios › Personalizados adds to the report catalogue, for people with `reports.custom`:
// Criar novo beside the page heading with a (?) that explains custom reports, and one card per
// saved report among the built-in ones. Why this server cannot run them shows only where a report
// is written or run (Unavailable.tsx): the catalogue stays a plain list (owner, 2026-12-04).
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../../components/HelpTip.js';
import { CustomReportCard } from './CustomReportCard.js';
import { customReportListQuery } from './queries.js';

export function CreateCustomReportAction() {
  const { t } = useTranslation();
  return (
    <div className="reports__heading-actions">
      <Link className="button" to="/relatorios/personalizados/novo">
        {t('reports.custom.createNew')}
      </Link>
      <HelpTip field={t('reports.custom.help')} text={t('reports.custom.helpText')} />
    </div>
  );
}

export function CustomReportCards() {
  const list = useQuery(customReportListQuery);
  if (list.isError) {
    return (
      <p className="error-text" role="alert">
        {list.error.message}
      </p>
    );
  }
  return list.data?.items.map((report) => <CustomReportCard key={report.id} report={report} />);
}
