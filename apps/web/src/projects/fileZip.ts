// Anexos › Baixar: what the button says and which files it asks for. Nothing checked → every file
// that matches the search, not only the page shown ("Baixar todos (.zip)"); N checked → those N
// ("Baixar N (.zip)").
import { PROJECT_FILES_ZIP_IDS_MAX, type ProjectFileZipQuery } from '@rr/shared';
import type { TFunction } from 'i18next';

export function zipButtonLabel(t: TFunction, checkedCount: number): string {
  if (checkedCount === 0) return t('projects.files.zip.all');
  return t('projects.files.zip.checked', { count: checkedCount });
}

export function zipQuery(search: string, checkedIds: ReadonlySet<string>): ProjectFileZipQuery {
  if (checkedIds.size === 0) return { search };
  return { search, ids: [...checkedIds].join(',') };
}

/** The checked files travel in the download's address, so one download takes a bounded number. */
export function tooManyPicked(checkedIds: ReadonlySet<string>): boolean {
  return checkedIds.size > PROJECT_FILES_ZIP_IDS_MAX;
}
