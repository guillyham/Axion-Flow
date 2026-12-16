// Anexos › Baixar (.zip), with how many files are checked and Limpar seleção. The API streams the
// archive (GET /projects/:id/attachments/zip); a refusal, such as too many files for one .zip,
// shows next to the button in Portuguese (apiErrorText).
import { PROJECT_FILES_ZIP_IDS_MAX } from '@rr/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Download } from '../components/icons.js';
import { saveDownload } from '../reports/downloadTimesheet.js';
import { tooManyPicked, zipButtonLabel, zipQuery, type FileFilter } from './fileZip.js';

export function ProjectFilesZip({
  projectId,
  filter,
  checked,
  total,
  onClear,
}: {
  projectId: string;
  filter: FileFilter;
  checked: ReadonlySet<string>;
  /** How many files match the filter: nothing to download when none. */
  total: number;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const download = async () => {
    setProblem(null);
    if (tooManyPicked(checked)) {
      setProblem(t('projects.files.zip.tooManyChecked', { count: PROJECT_FILES_ZIP_IDS_MAX }));
      return;
    }
    setBusy(true);
    try {
      saveDownload(await api.projectFilesZip(projectId, zipQuery(filter, checked)));
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="task-export">
      {checked.size > 0 && (
        <>
          <span className="task-export__count">
            {t('projects.files.zip.checkedCount', { count: checked.size })}
          </span>
          <button type="button" className="link-button" onClick={onClear}>
            {t('projects.files.zip.clear')}
          </button>
        </>
      )}
      <button
        type="button"
        className="button button--outline task-export__download"
        disabled={busy || (checked.size === 0 && total === 0)}
        onClick={() => void download()}
      >
        <Download />
        {busy
          ? t('projects.files.zip.downloading')
          : zipButtonLabel(t, checked.size, filter, total)}
      </button>
      {problem && (
        <span role="alert" className="error-text">
          {problem}
        </span>
      )}
    </div>
  );
}
