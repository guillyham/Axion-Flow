// The Horas por projeto XLSX download: what the PDF shows, as numbers people can sum, filter and
// pivot. Runrun.it has no Excel version of this report, so the layout is our own, built from the
// same pieces as the Timesheet workbook: the cover, the client summary, and one row per person,
// client and project (hours in decimal hours, shares as percentages).
import { type HoursReport } from '@rr/shared';
import ExcelJS from 'exceljs';
import { clientSummary, hoursShare, personBlocks } from './hours-export-table.js';
import {
  addCover,
  addTable,
  HOURS,
  SHARE,
  TEXT,
  WHOLE_NUMBER,
  workbookBytes,
  type WorkbookCell,
} from './xlsx-layout.js';

const hours = (seconds: number) => seconds / 3600;

/** Total, then each client: hours and their share of the total. */
function summaryRows(report: HoursReport): WorkbookCell[][] {
  return clientSummary(report).map((line) => [line.name, hours(line.seconds), hoursShare(line)]);
}

/** One row per person, client and project, in the PDF's order. */
function personRows(report: HoursReport): WorkbookCell[][] {
  return personBlocks(report).flatMap((person) => {
    let client = '';
    const rows: WorkbookCell[][] = [];
    for (const line of person.lines) {
      if (line.level === 'client') client = line.name;
      if (line.level !== 'project') continue;
      rows.push([
        person.name,
        hours(person.usefulSeconds),
        person.timeOffDays,
        client,
        line.name,
        hours(line.seconds),
        hoursShare(line),
      ]);
    }
    return rows;
  });
}

/** `report` with every filter label of the export (the screen leaves out "Todos os quadros"). */
export async function exportHoursXlsx(report: HoursReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = report.companyName;
  workbook.created = new Date(report.generatedAt);
  addCover(workbook, {
    title: 'Horas por projeto',
    from: report.from,
    to: report.to,
    now: new Date(report.generatedAt),
    timeZone: report.timezone,
    filterLabels: report.filterLabels,
  });
  addTable(
    workbook,
    'Resumo por Cliente',
    'Table1',
    [
      { header: 'Cliente', width: 40, numFmt: TEXT },
      { header: 'Horas Registradas', width: 20, numFmt: HOURS },
      { header: '% Horas Registradas', width: 22, numFmt: SHARE },
    ],
    summaryRows(report),
  );
  addTable(
    workbook,
    'Horas por pessoa',
    'Table2',
    [
      { header: 'Usuário', width: 28, numFmt: TEXT },
      { header: 'Horas Úteis', width: 14, numFmt: HOURS },
      { header: 'Férias (dias)', width: 14, numFmt: WHOLE_NUMBER },
      { header: 'Cliente', width: 28, numFmt: TEXT },
      { header: 'Projeto', width: 40, numFmt: TEXT },
      { header: 'Horas Registradas', width: 20, numFmt: HOURS },
      { header: 'Horas Registradas / Horas Úteis', width: 32, numFmt: SHARE },
    ],
    personRows(report),
  );
  return workbookBytes(workbook);
}
