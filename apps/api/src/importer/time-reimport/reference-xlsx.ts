// The owner's "Timesheet por cliente" exports from Runrun.it, read as reference totals for
// `pnpm time:reimport --check`. Their rows repeat for one person, task and day (split by stage,
// team and timer or typed), so they are added up; "Total de horas" keeps exact seconds (only its
// display rounds). Real files stay on the owner's computer; tests make their own.
import ExcelJS from 'exceljs';

export type ReferenceRow = { taskNumber: number; personName: string; day: string; seconds: number };

const SHEET = 'Timesheet Por Cliente';

/** An Excel date cell as `YYYY-MM-DD` (Runrun.it writes the day at midnight UTC). */
function dayOf(value: ExcelJS.CellValue): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    // An Excel serial day: days since 1899-12-30.
    return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

/** The workbook's rows, one per task, person and day, and the days they cover. */
export async function readReferenceWorkbook(
  file: string,
): Promise<{ from: string; to: string; rows: ReferenceRow[] }> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.getWorksheet(SHEET);
  if (!sheet) throw new Error(`${file} has no "${SHEET}" sheet`);
  const columns = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => columns.set(String(cell.value).trim(), column));
  const column = (name: string) => {
    const index = columns.get(name);
    if (index === undefined) throw new Error(`${file}: no "${name}" column`);
    return index;
  };
  const [person, task, date, total] = ['Usuário', 'ID da Tarefa', 'Data', 'Total de horas'].map(
    column,
  );
  const seconds = new Map<string, ReferenceRow>();
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const day = dayOf(row.getCell(date!).value);
    const taskNumber = Number(row.getCell(task!).value);
    const personName = String(row.getCell(person!).value ?? '').trim();
    if (day === null || !Number.isInteger(taskNumber)) return;
    const key = `${taskNumber} ${personName} ${day}`;
    const line = seconds.get(key) ?? { taskNumber, personName, day, seconds: 0 };
    line.seconds += Math.round(Number(row.getCell(total!).value ?? 0) * 3600);
    seconds.set(key, line);
  });
  const rows = [...seconds.values()].sort(
    (a, b) =>
      a.taskNumber - b.taskNumber ||
      a.personName.localeCompare(b.personName) ||
      a.day.localeCompare(b.day),
  );
  const days = rows.map((row) => row.day).sort();
  return { from: days[0] ?? '', to: days.at(-1) ?? '', rows };
}
