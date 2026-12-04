// Options belong to a task scope, not a company catalogue; sidebar fields refine that scope.
import { z } from 'zod';
import { encodedTaskFilters, type TaskFilterParams } from './task-filters.js';
import {
  subtaskFilters,
  taskTableFilters,
  type SubtaskFilter,
  type TaskTableFilter,
} from './task-table.js';
import { searchInput } from './numbered-pages.js';

export const taskFilterOptionsQuery = z.object({
  scope: encodedTaskFilters,
  filters: encodedTaskFilters,
  tableFilter: z.enum(taskTableFilters).default('all'),
  subtasks: z.enum(subtaskFilters).default('all'),
  tableSearch: searchInput,
});
const choices = z.array(z.object({ id: z.string(), name: z.string() }));
/**
 * Locked boards stay choices, so old work on them can still be found, but they say they are
 * locked: by the board itself or by one of its teams (as `acceptsNewTasks` in `GET /boards`).
 */
const boardChoices = z.array(z.object({ id: z.string(), name: z.string(), isLocked: z.boolean() }));
export const taskFilterOptionsResponse = z.object({
  boardIds: boardChoices,
  assigneeIds: choices,
  creatorIds: choices,
  followerIds: choices,
  projectIds: choices,
  clientIds: choices,
  typeIds: choices,
  tagIds: choices,
  stageIds: choices,
  urgentValues: choices,
});
export type TaskFilterOptions = z.infer<typeof taskFilterOptionsResponse>;
export type TaskFilterOptionsRequest = {
  scope?: TaskFilterParams;
  filters?: TaskFilterParams;
  tableFilter?: TaskTableFilter;
  subtasks?: SubtaskFilter;
  tableSearch?: string;
};
