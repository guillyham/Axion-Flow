// One saved custom report on the Relatórios catalogue, a card like the built-in reports': its
// name with a pencil that renames it in place (Enter saves, Esc cancels), its description, Abrir
// (the filter screen) and, at the bottom right, Excluir, which asks first.
import type { CustomReportSummary } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Pencil, SqlFile, Trash } from '../../components/icons.js';
import { DeleteCustomReportDialog } from './DeleteCustomReportDialog.js';
import { reloadSavedCustomReport } from './queries.js';

function RenameForm({ report, onDone }: { report: CustomReportSummary; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState(report.name);
  const rename = useMutation({
    mutationFn: (value: string) => api.updateCustomReport(report.id, { name: value }),
    onSuccess: async () => {
      await reloadSavedCustomReport(queryClient, report.id);
      onDone();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (value === '' || value === report.name) {
      onDone();
      return;
    }
    rename.mutate(value);
  };
  return (
    <form className="custom-report-card__rename" onSubmit={submit}>
      <input
        aria-label={t('reports.custom.renameField', { name: report.name })}
        value={name}
        maxLength={120}
        autoFocus
        disabled={rename.isPending}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onDone();
        }}
      />
      {rename.isError && (
        <p className="error-text" role="alert">
          {rename.error.message}
        </p>
      )}
    </form>
  );
}

export function CustomReportCard({ report }: { report: CustomReportSummary }) {
  const { t } = useTranslation();
  const [isRenaming, setIsRenaming] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  return (
    <article className="reports__card custom-report-card">
      <div className="reports__illustration" aria-hidden="true">
        <SqlFile size={72} />
      </div>
      <div className="custom-report-card__title">
        {isRenaming ? (
          <RenameForm report={report} onDone={() => setIsRenaming(false)} />
        ) : (
          <>
            <h2>{report.name}</h2>
            <button
              type="button"
              className="icon-button"
              aria-label={t('reports.custom.rename', { name: report.name })}
              onClick={() => setIsRenaming(true)}
            >
              <Pencil />
            </button>
          </>
        )}
      </div>
      <p>{report.description}</p>
      <div className="custom-report-card__actions">
        <Link
          className="button"
          to="/relatorios/personalizados/$reportId"
          params={{ reportId: report.id }}
          aria-label={t('reports.custom.openLabel', { name: report.name })}
        >
          {t('reports.open')}
        </Link>
        <button
          type="button"
          className="icon-button custom-report-card__delete"
          aria-label={t('reports.custom.deleteLabel', { name: report.name })}
          onClick={() => setIsDeleting(true)}
        >
          <Trash />
        </button>
      </div>
      {isDeleting && (
        <DeleteCustomReportDialog report={report} onClose={() => setIsDeleting(false)} />
      )}
    </article>
  );
}
