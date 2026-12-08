// What the searchable picker (SearchPicker.tsx) lists: options in sections, each section under an
// optional heading that cannot be picked (Projeto's client names). Kept apart from the component so
// the search can be tested on its own.
import { matchesSearch } from '../settings/listFilter.js';

export type PickerOption = { id: string; name: string };

export type PickerSection<Option extends PickerOption> = {
  /** A bold row above the options; null for a list without groups. */
  heading: string | null;
  options: Option[];
};

/**
 * The sections whose options match the typed text, ignoring case and accents, with only the
 * matching options. A section whose heading matches keeps all its options: typing a client's name
 * lists its projects (owner rule 2026-12-08). A section left with no option is dropped, heading
 * and all.
 */
export function matchingSections<Option extends PickerOption>(
  sections: readonly PickerSection<Option>[],
  query: string,
): PickerSection<Option>[] {
  const found: PickerSection<Option>[] = [];
  for (const section of sections) {
    if (section.heading !== null && matchesSearch([section.heading], query)) {
      found.push(section);
      continue;
    }
    const options = section.options.filter((option) => matchesSearch([option.name], query));
    if (options.length > 0) found.push({ heading: section.heading, options });
  }
  return found;
}

/** Every option in list order, without the headings: what ↑/↓ step through. */
export function pickableOptions<Option extends PickerOption>(
  sections: readonly PickerSection<Option>[],
): Option[] {
  return sections.flatMap((section) => section.options);
}
