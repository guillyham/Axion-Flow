// The same 18 columns as Excel, on landscape A2 pages with repeated headers and wrapped rows.
import PDFDocument from 'pdfkit';
import { reportHours } from '@rr/shared';
import type { TimesheetWorkbookData } from './export-xlsx.js';
import {
  displayDate,
  justificationColumns,
  justificationRows,
  timesheetColumns,
  timesheetRows,
  type ReportCell,
} from './timesheet-table.js';

const cellText = (value: ReportCell) =>
  value instanceof Date
    ? displayDate(value.toISOString().slice(0, 10))
    : typeof value === 'number' && !Number.isInteger(value)
      ? value.toLocaleString('pt-BR', { maximumFractionDigits: 6 })
      : String(value ?? '');

/** The line with its hours in words. */
function withWrittenHours(row: ReportCell[]): ReportCell[] {
  return row.map((cell, column) =>
    column === hoursColumn && typeof cell === 'number' ? reportHours(cell) : cell,
  );
}

const hoursColumn = timesheetColumns.indexOf('Total de horas');

/** `formatHours` writes each line's hours as 2h 14m 50s instead of 2,247222. */
export async function exportTimesheetPdf(
  data: TimesheetWorkbookData,
  { formatHours = false }: { formatHours?: boolean } = {},
): Promise<Buffer> {
  const document = new PDFDocument({
    size: 'A2',
    layout: 'landscape',
    margin: 28,
    bufferPages: true,
    info: { Title: 'Timesheet Por Cliente', Author: data.company.name },
  });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  document.fontSize(20).text('Timesheet Por Cliente');
  document
    .fontSize(11)
    .text(data.company.name)
    .text(`${displayDate(data.filters.from)} até ${displayDate(data.filters.to)}`);
  document.text(
    `Relatório gerado em: ${new Intl.DateTimeFormat('pt-BR', { timeZone: data.company.timezone, dateStyle: 'short', timeStyle: 'medium' }).format(data.now)}`,
  );
  for (const label of data.filterLabels) document.text(label);
  document
    .fontSize(9)
    .text(
      'Equipe: a primeira equipe do usuário. Centro de custo: não disponível. Origem importada: não informada.',
    );
  document.moveDown();

  function table(columns: string[], rows: ReportCell[][], weights: number[]) {
    const width = document.page.width - 56;
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const widths = weights.map((weight) => (weight / weightSum) * width);
    let y = document.y;
    function draw(values: string[], header: boolean) {
      document.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      const height = Math.max(
        28,
        ...values.map(
          (value, index) => document.heightOfString(value, { width: widths[index]! - 10 }) + 12,
        ),
      );
      if (y + height > document.page.height - 45) {
        document.addPage();
        y = 28;
        if (!header) draw(columns, true);
      }
      document.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      let x = 28;
      for (let index = 0; index < widths.length; index++) {
        const w = widths[index]!;
        document.rect(x, y, w, height).fillAndStroke(header ? '#28364a' : '#ffffff', '#cbd2dc');
        document.fillColor(header ? '#ffffff' : '#182333').text(values[index] ?? '', x + 5, y + 6, {
          width: w - 10,
          height: height - 10,
          lineBreak: true,
        });
        x += w;
      }
      y += height;
      document.y = y;
    }
    draw(columns, true);
    for (const row of rows) draw(row.map(cellText), false);
    if (!rows.length) {
      document
        .fillColor('#182333')
        .fontSize(11)
        .text('Nenhum registro no período.', 28, y + 12);
    }
  }
  table(
    timesheetColumns,
    formatHours ? timesheetRows(data).map(withWrittenHours) : timesheetRows(data),
    [7, 6, 9, 8, 7, 6, 8, 5, 10, 5, 16, 4, 6, 6, 8, 7, 9, 8],
  );
  document.addPage();
  document.fillColor('#182333').fontSize(18).text('Justificativa');
  document.moveDown();
  table(justificationColumns, justificationRows(data), [1, 2, 5, 1, 4]);
  const pages = document.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    document.switchToPage(index);
    document
      .fillColor('#566268')
      .fontSize(8)
      .text(`${index + 1} / ${pages.count}`, 28, document.page.height - 28, { lineBreak: false });
  }
  document.end();
  return output;
}
