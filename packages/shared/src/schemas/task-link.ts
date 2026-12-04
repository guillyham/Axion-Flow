// Task links inside a description: `GET /task-links` finds the tasks a person may link to (the
// description editor's # picker) and tells the editor which linked tasks the reader can see, so a
// link shows `#number Title` only for those. A task the reader cannot see (or one deleted) is
// simply not in the answer: its link shows `#number` alone, never its title.
import { z } from 'zod';
import { textInput } from '../text.js';
import { idInput } from './common.js';
import { TASK_NUMBER_MAX } from './task.js';

/** How many tasks the picker lists at most. */
export const TASK_LINK_SEARCH_LIMIT = 10;

/** How many linked tasks one request can ask about (a long checklist of links). */
export const TASK_LINK_NUMBERS_MAX = 200;

const taskNumber = z.coerce.number<string>().int().positive().max(TASK_NUMBER_MAX);

/** "true" or "false" in the query string; absent is false. */
const isOnParam = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

/**
 * `search`: a number ("589", "#589") or words of a title. `numbers`: "12,34,56", the tasks a
 * description links to. One of the two.
 *
 * The picker's filter row narrows a search by words: `boardId` (the board of the task being
 * edited), `isOpen` (leaves out closed tasks), `isMine` (only tasks the reader is assigned to).
 * A search by number ignores them, so a number the person already knows is always found.
 */
export const taskLinkQuery = z
  .object({
    search: textInput({ min: 0, max: 200 }).optional(),
    boardId: idInput.optional(),
    isOpen: isOnParam,
    isMine: isOnParam,
    numbers: z
      .string()
      .optional()
      .transform((text) => (text === undefined || text === '' ? undefined : text.split(',')))
      .pipe(z.array(taskNumber).max(TASK_LINK_NUMBERS_MAX).optional()),
  })
  .refine((query) => (query.search === undefined) !== (query.numbers === undefined), {
    message: 'Send search or numbers, not both',
  })
  .refine(
    (query) =>
      query.search !== undefined || (query.boardId === undefined && !query.isOpen && !query.isMine),
    { message: 'The filters go with search only' },
  );

/** The filters of a search by words (taskLinkQuery). */
export type TaskLinkFilters = { boardId?: string; isOpen: boolean; isMine: boolean };

export const taskLinkResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  isClosed: z.boolean(),
});
export type TaskLinkResponse = z.infer<typeof taskLinkResponse>;

export const taskLinkListResponse = z.object({ items: z.array(taskLinkResponse) });
export type TaskLinkListResponse = z.infer<typeof taskLinkListResponse>;
