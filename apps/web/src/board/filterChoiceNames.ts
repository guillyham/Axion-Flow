// How the filter panel names the choices the API offers (GET /tasks/filter-options): the viewer
// reads as "me" in the people fields, urgency as yes or no, and a locked board keeps its place but
// says it is locked, so old work on it can still be found.
import type { TaskFilterOptions } from '@rr/shared';
import type { FilterChoice } from '../components/FilterField.js';
import type { FilterChoices } from '../components/FilterSidebar.js';

type Translate = (key: string) => string;

const PEOPLE_FIELDS: readonly string[] = ['assigneeIds', 'creatorIds', 'followerIds'];

export function filterChoiceNames(
  options: TaskFilterOptions,
  { t, meId }: { t: Translate; meId: string | null },
): FilterChoices {
  const choices: FilterChoices = {};
  for (const [field, values] of Object.entries(options)) {
    choices[field as keyof FilterChoices] = values.map((value) =>
      namedChoice(field, value, { t, meId }),
    );
  }
  return choices;
}

function namedChoice(
  field: string,
  value: FilterChoice & { isLocked?: boolean },
  { t, meId }: { t: Translate; meId: string | null },
): FilterChoice {
  const { id } = value;
  if (field === 'urgentValues') {
    return { id, name: t(id === 'true' ? 'filters.urgentYes' : 'filters.urgentNo') };
  }
  if (PEOPLE_FIELDS.includes(field) && id === meId) return { id, name: t('filters.me') };
  if (value.isLocked) return { id, name: `${value.name} (${t('boardList.locked')})` };
  return { id, name: value.name };
}
