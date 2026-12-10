// What the searchable picker (SearchPicker.tsx) lists: options in sections, each section under an
// optional heading that cannot be picked (Projeto's client names). Kept apart from the component so
// the search can be tested on its own.
import { matchesEveryWord } from '@rr/shared';

export type PickerOption = {
  id: string;
  name: string;
  /** The option shows but cannot be picked, for this reason, said beside its name. */
  disabledReason?: string;
};

export type PickerSection<Option extends PickerOption> = {
  /** A bold row above the options; null for a list without groups. */
  heading: string | null;
  options: Option[];
};

/**
 * The sections whose options match the typed text, with only the matching options. Every typed
 * word must appear, in any order, ignoring case and accents (as PostgreSQL's rr_ci compares), in
 * the option's name or its section's heading: typing a client's name lists its projects, and
 * "modelo custom" finds Informática Modelo's Customização (owner rule 2026-12-08). A section left with no option is
 * dropped, heading and all.
 */
export function matchingSections<Option extends PickerOption>(
  sections: readonly PickerSection<Option>[],
  query: string,
): PickerSection<Option>[] {
  const found: PickerSection<Option>[] = [];
  for (const section of sections) {
    const heading = section.heading ?? '';
    const options = section.options.filter((option) =>
      matchesEveryWord(`${heading} ${option.name}`, query),
    );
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
