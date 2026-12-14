// Stream only the project's seven table columns. String cells never become spreadsheet formulas.
import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import { assertCanSee, type Db } from '@rr/db';
import { AppError, type Actor, type projectTaskExportBody } from '@rr/shared';
import type { z } from 'zod';
import { taskTableExportIds, taskTableRows } from '../company-lists/task-table.js';
import { activityDays } from './days.js';

const MAX_ROWS = 1_048_575; // One Excel sheet, excluding its header.
type Request = z.output<typeof projectTaskExportBody>;

export async function exportProjectTasks(
  db: Db,
  actor: Actor,
  projectId: string,
  request: Request,
  timezone: string,
  now: Date,
) {
  await assertCanSee('project', db, actor, projectId);
  const taskIds = await taskTableExportIds(
    db,
    actor,
    { ...request, projectId, subtasks: 'all', page: 1, pageSize: MAX_ROWS + 1 },
    timezone,
    now,
  );
  if (taskIds.length > MAX_ROWS)
    throw new AppError('validation', 400, undefined, 'Too many rows for one XLSX worksheet');
  if (request.numbers && taskIds.length !== request.numbers.length)
    throw new AppError('not_found', 404);
  const output = new PassThrough();
  const write = async () => {
    const book = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: output,
      useStyles: true,
      useSharedStrings: false,
    });
    book.created = now;
    const sheet = book.addWorksheet('Tarefas', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      ['ID', 12],
      ['Título', 80],
      ['Atividade', 16],
      ['Estado', 22],
      ['Alocados', 32],
      ['Progresso', 20],
      ['Tags', 35],
    ].map(([header, width]) => ({ header: String(header), width: Number(width) }));
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(1, taskIds.length + 1), column: 7 },
    };
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).commit();
    const days = activityDays(now, timezone);
    for (let offset = 0; offset < taskIds.length; offset += 500) {
      const page = taskIds.slice(offset, offset + 500);
      const rows = await taskTableRows(db, actor.companyId, page, days, now);
      for (const task of rows) {
        const row = sheet.addRow([
          task.number,
          task.title,
          // All the time spent on the task, as the table's Atividade shows it.
          task.workedSeconds / 86400,
          task.stageName,
          task.assignees.map((person) => person.name).join('; '),
          task.estimateMinutes
            ? task.workedSeconds / (task.estimateMinutes * 60)
            : 'Sem estimativa',
          task.tags.map((tag) => tag.name).join('; '),
        ]);
        row.getCell(3).numFmt = '[h]"h"mm';
        if (task.estimateMinutes) row.getCell(6).numFmt = '0%';
        row.alignment = { vertical: 'top', wrapText: true };
        row.commit();
      }
    }
    sheet.commit();
    await book.commit();
  };
  void write().catch((error: unknown) =>
    output.destroy(error instanceof Error ? error : new Error(String(error))),
  );
  return output;
}
