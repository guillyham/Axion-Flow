// What the tag picker (TagPicker.tsx) lists for a search: the company's tags
// whose name holds the search, accents and capitals ignored, and a NOVO row that creates a tag
// named as typed when no tag has exactly that name. Archived tags (spec §20) leave the picker but
// stay on the tasks that carry them, so a carried one is still listed, ticked, to take it off.
import { foldedForSearch } from '@rr/shared';

type PickableTag = { id: string; name: string; isArchived: boolean };

/** The tags to list for `query`, in the order given; `carriedIds` are the task's own tags. */
export function tagsToOffer<Tag extends PickableTag>(
  tags: readonly Tag[],
  query: string,
  carriedIds: readonly string[],
): Tag[] {
  const wanted = foldedForSearch(query.trim());
  return tags.filter((tag) => {
    if (tag.isArchived && !carriedIds.includes(tag.id)) return false;
    return foldedForSearch(tag.name).includes(wanted);
  });
}

/**
 * Whether to show the NOVO row for `query`: something typed, a person who may create tags
 * (`lists.tags`), and no tag, archived or not, with that name. The database's tag names are
 * unique without regard to accents and capitals, so such a name would be refused.
 */
export function offersNewTag(
  tags: readonly PickableTag[],
  query: string,
  mayCreateTags: boolean,
): boolean {
  const typed = foldedForSearch(query.trim());
  if (!mayCreateTags || typed === '') return false;
  return !tags.some((tag) => foldedForSearch(tag.name.trim()) === typed);
}
