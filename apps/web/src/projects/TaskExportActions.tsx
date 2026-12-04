// Export the selected project tasks or all matching rows, using the current table filters/order.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import type { TaskTableView } from '../task-table/taskTableView.js';
import { encodedSidebarFilters } from '../task-table/taskTableFilters.js';

export function TaskExportActions({
  projectId,
  view,
  selected,
  total,
  onClear,
}: {
  projectId: string;
  view: TaskTableView;
  selected: ReadonlySet<number>;
  total: number;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const download = async (onlySelected: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      const file = await api.exportProjectTasks(projectId, {
        filter: view.filter,
        search: view.search,
        sort: view.sort,
        direction: view.direction,
        taskFilters: encodedSidebarFilters(view.fields),
        ...(onlySelected ? { numbers: [...selected] } : {}),
      });
      const url = URL.createObjectURL(file.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="task-export">
      {selected.size > 0 && (
        <>
          <button
            type="button"
            className="button button--outline"
            disabled={busy}
            onClick={() => void download(true)}
          >
            {t('taskTable.export.selected', { count: selected.size })}
          </button>
          <button type="button" className="link-button" onClick={onClear}>
            {t('taskTable.export.clear')}
          </button>
        </>
      )}
      <button
        type="button"
        className="button button--outline"
        disabled={busy || total === 0}
        onClick={() => void download(false)}
      >
        {t(busy ? 'taskTable.export.exporting' : 'taskTable.export.all', { count: total })}
      </button>
      {problem && (
        <span role="alert" className="error-text">
          {problem}
        </span>
      )}
    </div>
  );
}
