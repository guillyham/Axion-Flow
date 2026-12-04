// The custom report editor: name, description and the SQL, typed, pasted, picked from a .sql file
// or dropped onto the query. Testar runs what is in the box now and shows the first rows; Salvar
// keeps it. Whether this server can run SQL at all is the screen's to say (`canRun`).
import {
  CUSTOM_REPORT_DESCRIPTION_MAX,
  CUSTOM_REPORT_NAME_MAX,
  CUSTOM_REPORT_ROW_LIMIT,
  CUSTOM_REPORT_TIMEOUT_SECONDS,
  type CustomReportResult,
} from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomReportResultTable } from './CustomReportResultTable.js';
import { QueryError } from './QueryError.js';
import { readSqlFile } from './sqlFile.js';

export type CustomReportDraft = { name: string; description: string; sql: string };

type Props = {
  initial: CustomReportDraft;
  /** False when this server cannot run SQL: Testar is then off, Salvar still works. */
  canRun: boolean;
  onTest: (sql: string) => Promise<CustomReportResult>;
  onSave: (draft: CustomReportDraft) => Promise<void>;
  /** The views and columns the SQL can read, beside the editor. */
  dictionary: ReactNode;
};

/** What the file picker or a drop said last: the file read, or why not. */
type FileNote = { kind: 'loaded'; name: string } | { kind: 'problem'; key: string } | null;

export function CustomReportEditor({ initial, canRun, onTest, onSave, dictionary }: Props) {
  const { t } = useTranslation();
  const ids = { name: useId(), description: useId(), sql: useId(), hint: useId() };
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(initial);
  const [fileNote, setFileNote] = useState<FileNote>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const test = useMutation({ mutationFn: onTest });
  const save = useMutation({ mutationFn: onSave });

  const change = (field: keyof CustomReportDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setMissing(null);
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    const reading = await readSqlFile(file);
    if ('problem' in reading) {
      setFileNote({ kind: 'problem', key: `reports.custom.file.${reading.problem}` });
      return;
    }
    change('sql', reading.sql);
    setFileNote({ kind: 'loaded', name: file.name });
    test.reset();
  };

  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragging(false);
    void loadFile(event.dataTransfer.files[0]);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.name.trim() === '') {
      setMissing(t('reports.custom.nameRequired'));
      return;
    }
    if (draft.sql.trim() === '') {
      setMissing(t('reports.custom.sqlRequired'));
      return;
    }
    save.mutate(draft);
  };

  return (
    <div className="custom-report__layout">
      <form className="reports__form custom-report__form" onSubmit={submit} noValidate>
        <label className="reports__field" htmlFor={ids.name}>
          <span>{t('reports.custom.name')}</span>
          <input
            id={ids.name}
            value={draft.name}
            maxLength={CUSTOM_REPORT_NAME_MAX}
            onChange={(event) => change('name', event.target.value)}
          />
        </label>
        <label className="reports__field" htmlFor={ids.description}>
          <span>{t('reports.custom.description')}</span>
          <textarea
            id={ids.description}
            rows={2}
            value={draft.description}
            maxLength={CUSTOM_REPORT_DESCRIPTION_MAX}
            onChange={(event) => change('description', event.target.value)}
          />
        </label>
        <div className="reports__field">
          <label htmlFor={ids.sql}>{t('reports.custom.sql')}</label>
          <div className="custom-report__file">
            <button
              type="button"
              className="button button--outline"
              onClick={() => fileInput.current?.click()}
            >
              {t('reports.custom.chooseFile')}
            </button>
            <span>{t('reports.custom.dropHint')}</span>
            <input
              ref={fileInput}
              type="file"
              accept=".sql"
              hidden
              aria-label={t('reports.custom.chooseFile')}
              onChange={(event) => {
                void loadFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>
          <textarea
            id={ids.sql}
            className={`custom-report__sql${isDragging ? ' custom-report__sql--dragging' : ''}`}
            rows={14}
            spellCheck={false}
            value={draft.sql}
            aria-describedby={ids.hint}
            onChange={(event) => change('sql', event.target.value)}
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={drop}
          />
          <small id={ids.hint}>
            {t('reports.custom.sqlHint', {
              seconds: CUSTOM_REPORT_TIMEOUT_SECONDS,
              limit: CUSTOM_REPORT_ROW_LIMIT.toLocaleString('pt-BR'),
            })}
          </small>
          {fileNote?.kind === 'loaded' && (
            <small role="status">{t('reports.custom.fileLoaded', { name: fileNote.name })}</small>
          )}
          {fileNote?.kind === 'problem' && (
            <small className="error-text" role="alert">
              {t(fileNote.key)}
            </small>
          )}
        </div>
        {missing && (
          <p className="error-text" role="alert">
            {missing}
          </p>
        )}
        {save.error && <QueryError error={save.error} sql={draft.sql} />}
        <div className="custom-report__actions">
          <button
            type="button"
            className="button button--outline"
            disabled={!canRun || draft.sql.trim() === '' || test.isPending}
            onClick={() => test.mutate(draft.sql)}
          >
            {test.isPending ? t('reports.custom.testing') : t('reports.custom.test')}
          </button>
          <button type="submit" className="button" disabled={save.isPending}>
            {save.isPending ? t('reports.custom.saving') : t('reports.custom.save')}
          </button>
        </div>
        {test.error && <QueryError error={test.error} sql={draft.sql} />}
        {test.data && (
          <section aria-label={t('reports.custom.testResult')}>
            <h2 className="custom-report__subtitle">{t('reports.custom.testResult')}</h2>
            <CustomReportResultTable
              key={test.submittedAt}
              result={test.data}
              label={t('reports.custom.testResult')}
            />
          </section>
        )}
      </form>
      {dictionary}
    </div>
  );
}
