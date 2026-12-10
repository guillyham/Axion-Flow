// The Horas por projeto PDF, laid out like Runrun.it's report (without its logo or branding): on A4
// pages, the title and generation time, the filters on one line, the company and period, the client
// summary, then one table per person, each kept on one page when it fits, and "Página n/total".
import { reportDuration, reportPercentage, type HoursReport } from '@rr/shared';
import PDFDocument from 'pdfkit';
import {
  clientSummary,
  generatedOnText,
  periodText,
  personBlocks,
  usefulHoursText,
  type HoursLine,
} from './hours-export-table.js';

const LEFT = 40;
const TOP = 48;
const BOTTOM_ROOM = 64; // Kept free at the foot of each page for the page number.
const NAME_WIDTH = 270;
const HOURS_WIDTH = 110;
const SHARE_WIDTH = 135; // The three add up to the A4 page less its margins (515).
const HEADER_HEIGHT = 30;
const ROW_HEIGHT = 20;
const TABLE_GAP = 22;
const PROJECT_INDENT = 12;
const TEXT_COLOR = '#182333';
const MUTED_COLOR = '#566268';

type Doc = PDFKit.PDFDocument;
type TableHeading = { title: string; subtitle?: string; columns: [string, string] };

function lastY(document: Doc) {
  return document.page.height - BOTTOM_ROOM;
}

function writeOpening(document: Doc, report: HoursReport) {
  document
    .fillColor(TEXT_COLOR)
    .font('Helvetica')
    .fontSize(22)
    .text('Horas por projeto', LEFT, TOP);
  document.fontSize(8).text(generatedOnText(new Date(report.generatedAt), report.timezone));
  document.moveDown(1.6).fontSize(13).text('Filtro aplicado');
  document.fontSize(8).text(report.filterLabels.join(', '));
  document.moveDown(1).fontSize(13).text(report.companyName);
  document.fontSize(7.5).text(periodText(report.from, report.to));
  document.moveDown(2);
}

function writeHeading(document: Doc, heading: TableHeading, y: number) {
  const valuesX = LEFT + NAME_WIDTH;
  const middle = y + HEADER_HEIGHT / 2 - 4;
  document.fillColor(TEXT_COLOR).font('Helvetica-Bold').fontSize(8.5);
  if (heading.subtitle) {
    document.text(heading.title, LEFT, y + 6, { width: NAME_WIDTH, lineBreak: false });
    document
      .font('Helvetica')
      .fontSize(6.5)
      .fillColor(MUTED_COLOR)
      .text(heading.subtitle, LEFT, y + 17, { width: NAME_WIDTH, lineBreak: false });
  } else {
    document.text(heading.title, LEFT, middle, { width: NAME_WIDTH, lineBreak: false });
  }
  document.fillColor(TEXT_COLOR).font('Helvetica-Bold').fontSize(8.5);
  document.text(heading.columns[0], valuesX, middle, { width: HOURS_WIDTH, align: 'right' });
  document.text(heading.columns[1], valuesX + HOURS_WIDTH, middle, {
    width: SHARE_WIDTH,
    align: 'right',
  });
  document
    .moveTo(LEFT, y + HEADER_HEIGHT)
    .lineTo(LEFT + NAME_WIDTH + HOURS_WIDTH + SHARE_WIDTH, y + HEADER_HEIGHT)
    .lineWidth(0.5)
    .strokeColor('#cbd2dc')
    .stroke();
}

function writeLine(document: Doc, line: HoursLine, y: number) {
  const indent = line.level === 'project' ? PROJECT_INDENT : 0;
  const values = [reportDuration(line.seconds), reportPercentage(line.seconds, line.denominator)];
  const top = y + 6;
  document.fillColor(TEXT_COLOR).font(line.level === 'project' ? 'Helvetica' : 'Helvetica-Bold');
  document.fontSize(8.5).text(line.name, LEFT + indent, top, {
    width: NAME_WIDTH - indent - 8,
    lineBreak: false,
    ellipsis: true,
  });
  document.text(values[0]!, LEFT + NAME_WIDTH, top, { width: HOURS_WIDTH, align: 'right' });
  document.text(values[1]!, LEFT + NAME_WIDTH + HOURS_WIDTH, top, {
    width: SHARE_WIDTH,
    align: 'right',
  });
}

/**
 * One table. It starts on a new page when it does not fit what is left of this one but fits a
 * page of its own; a table longer than a page breaks between rows and repeats its heading.
 */
function writeTable(document: Doc, heading: TableHeading, lines: HoursLine[]) {
  const height = HEADER_HEIGHT + lines.length * ROW_HEIGHT;
  const pageRoom = lastY(document) - TOP;
  let y = document.y;
  if (y + height > lastY(document) && height <= pageRoom) {
    document.addPage();
    y = TOP;
  }
  writeHeading(document, heading, y);
  y += HEADER_HEIGHT;
  for (const line of lines) {
    if (y + ROW_HEIGHT > lastY(document)) {
      document.addPage();
      writeHeading(document, heading, TOP);
      y = TOP + HEADER_HEIGHT;
    }
    writeLine(document, line, y);
    y += ROW_HEIGHT;
  }
  document.x = LEFT;
  document.y = y + TABLE_GAP;
}

function writePageNumbers(document: Doc) {
  const pages = document.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    document.switchToPage(index);
    const footY = document.page.height - 44;
    const right = document.page.width - LEFT;
    document
      .moveTo(LEFT, footY)
      .lineTo(right, footY)
      .lineWidth(0.5)
      .strokeColor('#566268')
      .stroke();
    document
      .fillColor(MUTED_COLOR)
      .font('Helvetica')
      .fontSize(7.5)
      .text(`Página ${index + 1}/${pages.count}`, LEFT, footY + 10, {
        width: right - LEFT,
        align: 'right',
        lineBreak: false,
      });
  }
}

/** `report` with every filter label of the export (the screen leaves out "Todos os quadros"). */
export async function exportHoursPdf(report: HoursReport): Promise<Buffer> {
  const document = new PDFDocument({
    size: 'A4',
    margins: { top: TOP, left: LEFT, right: LEFT, bottom: 20 },
    bufferPages: true,
    info: { Title: 'Horas por projeto', Author: report.companyName },
  });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  writeOpening(document, report);
  writeTable(
    document,
    { title: 'Resumo por Cliente', columns: ['Horas Registradas', '% Horas Registradas'] },
    clientSummary(report),
  );
  for (const person of personBlocks(report)) {
    writeTable(
      document,
      {
        title: person.name,
        subtitle: usefulHoursText(person),
        columns: ['Horas Registradas', 'Horas Registradas / Horas Úteis'],
      },
      person.lines,
    );
  }
  if (report.people.length === 0) {
    document.fillColor(TEXT_COLOR).font('Helvetica').fontSize(10);
    document.text('Nenhum registro no período.', LEFT, document.y);
  }
  writePageNumbers(document);
  document.end();
  return output;
}
