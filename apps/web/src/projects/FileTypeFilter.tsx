// Anexos › Tipo: one button per file type of the project, with how many files it has (owner,
// 2026-12-16: only the .sql in the .zip, say). Any number may be on; none on shows every type. The
// counts follow the search, not the types chosen, so the others stay on offer.
import { NO_FILE_EXTENSION, type ProjectFileExtension } from '@rr/shared';
import { useTranslation } from 'react-i18next';

export function FileTypeFilter({
  types,
  chosen,
  onChange,
}: {
  types: readonly ProjectFileExtension[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}) {
  const { t } = useTranslation();
  // A chosen type the search left without files stays, so it can still be turned off.
  const emptied = chosen.filter((name) => !types.some((type) => type.extension === name));
  const offered = [...types, ...emptied.map((extension) => ({ extension, count: 0 }))];
  // One type is no choice.
  if (offered.length < 2 && chosen.length === 0) return null;

  const toggle = (extension: string) =>
    onChange(
      chosen.includes(extension)
        ? chosen.filter((name) => name !== extension)
        : [...chosen, extension],
    );

  return (
    <div className="file-types" role="group" aria-label={t('projects.files.types.label')}>
      <span className="file-types__label" aria-hidden="true">
        {t('projects.files.types.label')}
      </span>
      {offered.map(({ extension, count }) => (
        <button
          key={extension}
          type="button"
          className="file-types__option"
          aria-pressed={chosen.includes(extension)}
          onClick={() => toggle(extension)}
        >
          {extension === NO_FILE_EXTENSION ? t('projects.files.types.none') : `.${extension}`}{' '}
          <span className="file-types__count">{count}</span>
        </button>
      ))}
      {chosen.length > 0 && (
        <button type="button" className="link-button" onClick={() => onChange([])}>
          {t('projects.files.types.clear')}
        </button>
      )}
    </div>
  );
}
