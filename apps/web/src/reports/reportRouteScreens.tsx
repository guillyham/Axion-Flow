// What each Relatórios address draws (router.tsx): the report screens with the kind or the saved
// report the address names. Kept here, beside the screens, so all of Relatórios is one file the
// router loads when someone first opens a report, and not part of every visit's first download.
import { useParams } from '@tanstack/react-router';
import { CustomReportEditorScreen } from './custom/CustomReportEditorScreen.js';
import { CustomReportFilterScreen } from './custom/CustomReportFilterScreen.js';
import { ReportsScreen } from './ReportsScreen.js';

/** /relatorios: the list of reports. */
export function ReportsListScreen() {
  return <ReportsScreen />;
}

/** /relatorios/planilhas. */
export function TimesheetReportScreen() {
  return <ReportsScreen kind="timesheet" />;
}

/** /relatorios/horas-por-projeto. */
export function ProjectHoursReportScreen() {
  return <ReportsScreen kind="hours" />;
}

/** /relatorios/personalizados/novo. */
export function NewCustomReportScreen() {
  return <CustomReportEditorScreen />;
}

/** /relatorios/personalizados/$reportId: a saved report's filters. */
export function CustomReportScreen() {
  const { reportId } = useParams({ from: '/authed/relatorios/personalizados/$reportId' });
  return <CustomReportFilterScreen key={reportId} reportId={reportId} />;
}

/** /relatorios/personalizados/$reportId/editar. */
export function EditCustomReportScreen() {
  const { reportId } = useParams({ from: '/authed/relatorios/personalizados/$reportId/editar' });
  return <CustomReportEditorScreen key={reportId} reportId={reportId} />;
}
