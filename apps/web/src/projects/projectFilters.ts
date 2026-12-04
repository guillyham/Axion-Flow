// Empty criteria stay out of the URL; zero bounds and explicit missing values stay in it.
import { encodedProjectFilters, type ProjectFieldFilters } from '@rr/shared';

export function readProjectFilters(fields: string): ProjectFieldFilters {
  const parsed = encodedProjectFilters.safeParse(fields);
  return parsed.success ? parsed.data : {};
}

export function encodeProjectFilters(fields: ProjectFieldFilters): string {
  const cleaned = { ...fields };
  if (!cleaned.clientIds?.length) delete cleaned.clientIds;
  for (const group of ['dates', 'numbers'] as const) {
    const ranges = Object.entries(cleaned[group] ?? {}).filter(
      ([, range]) => range && Object.values(range).some((value) => value !== undefined),
    );
    if (!ranges.length) delete cleaned[group];
    else Object.assign(cleaned, { [group]: Object.fromEntries(ranges) });
  }
  return Object.keys(cleaned).length ? JSON.stringify(cleaned) : '';
}
