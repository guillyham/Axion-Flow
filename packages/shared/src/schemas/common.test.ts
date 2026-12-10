// Ids in requests: the database compares ids by their bytes (migration 0012_ids_collate_c), so
// an id typed or linked in lower case is upper-cased here, where it used to match through rr_ci.
import { newId } from '../ids.js';
import { idInput, idParams } from './common.js';
import { organizeStageBody } from './stage-organize.js';
import { taskFilterQuery } from './task-filters.js';

test('an id in lower case reads as the upper-case id it names', () => {
  const id = newId();

  expect(idInput.parse(id.toLowerCase())).toBe(id);
  expect(idParams.parse({ id: id.toLowerCase() })).toEqual({ id });
});

test('a list of ids in a filter is upper-cased too', () => {
  const first = newId();
  const second = newId();

  const parsed = taskFilterQuery.parse({
    assigneeIds: `${first.toLowerCase()},${second}`,
  });

  expect(parsed.assigneeIds).toEqual([first, second]);
});

test('a word that stands beside ids, `urgent` in a column order, is kept as written', () => {
  const typeId = newId();

  const parsed = organizeStageBody.parse({ order: ['urgent', typeId.toLowerCase()] });

  expect(parsed.order).toEqual(['urgent', typeId]);
});

test('Organizar may turn the column automatic or not, and leaves it as it is when not said', () => {
  const typeId = newId();

  expect(organizeStageBody.parse({ order: [typeId], isOrganizedAutomatically: true })).toEqual({
    order: [typeId],
    isOrganizedAutomatically: true,
  });
  expect(organizeStageBody.parse({ order: [typeId] })).not.toHaveProperty(
    'isOrganizedAutomatically',
  );
});
