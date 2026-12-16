// Anexos › Baixar: what the button says and which files it asks for. Nothing checked → every file
// that matches the search and the chosen types, not only the page shown ("Baixar todos (.zip)", or
// "Baixar N (.zip)" with types chosen); N checked → those N ("Baixar N (.zip)").
import { PROJECT_FILES_ZIP_IDS_MAX, type ProjectFileZipQuery } from '@rr/shared';
import type { TFunction } from 'i18next';

/** Which files Anexos shows: the search, and the types chosen (none: every type). */
export type FileFilter = { search: string; types: readonly string[] };

/** `matching`: how many files the list has, every page of it. */
export function zipButtonLabel(
  t: TFunction,
  checkedCount: number,
  { types }: FileFilter,
  matching: number,
): string {
  if (checkedCount > 0) return t('projects.files.zip.checked', { count: checkedCount });
  if (types.length > 0) return t('projects.files.zip.checked', { count: matching });
  return t('projects.files.zip.all');
}

/** The filter as the API takes it; the list and the .zip ask for the same files. */
export function fileFilterQuery({ search, types }: FileFilter) {
  return types.length === 0 ? { search } : { search, extensions: types.join(',') };
}

export function zipQuery(filter: FileFilter, checkedIds: ReadonlySet<string>): ProjectFileZipQuery {
  if (checkedIds.size === 0) return fileFilterQuery(filter);
  return { ...fileFilterQuery(filter), ids: [...checkedIds].join(',') };
}

/** The checked files travel in the download's address, so one download takes a bounded number. */
export function tooManyPicked(checkedIds: ReadonlySet<string>): boolean {
  return checkedIds.size > PROJECT_FILES_ZIP_IDS_MAX;
}
