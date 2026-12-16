// The project page's Anexos: every file of the project's tasks and their comments that the person
// can see (GET /projects/:id/attachments), newest first, with Buscar, Tipo (FileTypeFilter.tsx) and
// pages. The name downloads the file; "Anexado a" opens its task. Rows can be checked, page by page,
// for Baixar (.zip); the checks hold across pages and go when the search or the types change, like
// the Tarefas tab's.
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import { PROJECT_FILES_PAGE_SIZE, type ProjectFileResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenFilters } from '../components/ScreenFilters.js';
import { API_BASE } from '../api.js';
import { projectFilesQuery } from '../queries.js';
import { FileTag } from '../task/FileTag.js';
import { formatFileSize } from '../task/fileSize.js';
import { RangeAndPager, SearchBox } from '../lists/ListControls.js';
import { formatMoment } from '../lists/listDates.js';
import { pageCount, pageRange } from '../lists/listNumbers.js';
import { fileFilterQuery } from './fileZip.js';
import { FileTypeFilter } from './FileTypeFilter.js';
import { ProjectFilesZip } from './ProjectFilesZip.js';

/** The checked files: kept for one project and filter, so a new search or type starts with none. */
type Checked = { key: string; ids: ReadonlySet<string> };

export function ProjectFiles({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [types, setTypes] = useState<readonly string[]>([]);
  const [pageNumber, setPageNumber] = useState(1);
  const [checkedState, setChecked] = useState<Checked>({ key: '', ids: new Set() });
  const onSearch = useCallback((text: string) => {
    setSearch(text);
    setPageNumber(1);
  }, []);
  const onTypes = (chosen: readonly string[]) => {
    setTypes(chosen);
    setPageNumber(1);
    setChecked({ key: '', ids: new Set() });
  };
  const filter = { search, types };
  const list = useQuery(
    projectFilesQuery(projectId, {
      ...fileFilterQuery(filter),
      page: pageNumber,
      pageSize: PROJECT_FILES_PAGE_SIZE,
    }),
  );
  const page = list.data;
  const range = page ? pageRange(page.page, page.pageSize, page.total) : null;
  const checkedKey = JSON.stringify({ projectId, search, types });
  const checked = checkedState.key === checkedKey ? checkedState.ids : new Set<string>();
  const check = (ids: string[], isChecked: boolean) => {
    const next = new Set(checked);
    for (const id of ids) {
      if (isChecked) next.add(id);
      else next.delete(id);
    }
    setChecked({ key: checkedKey, ids: next });
  };

  const screenFields: ScreenFilter[] = [
    {
      key: 'search',
      quick: true,
      label: t('projects.files.searchLabel'),
      active: search !== '',
      control: (
        <SearchBox label={t('projects.files.searchLabel')} initial={search} onSearch={onSearch} />
      ),
    },
    {
      key: 'types',
      quick: true,
      label: t('projects.files.types.label'),
      active: types.length > 0,
      // Drawn under the toolbar, on a line of its own.
      control: null,
    },
  ];

  return (
    <ScreenFilters
      fields={screenFields}
      onClear={() => {
        onSearch('');
        onTypes([]);
      }}
    >
      <div className="project-list">
        <div className="list-toolbar">
          <QuickFilters fields={screenFields} />
          <h2 className="list-toolbar__title">{t('projects.files.title')}</h2>
          <ProjectFilesZip
            projectId={projectId}
            filter={filter}
            checked={checked}
            total={page?.total ?? 0}
            onClear={() => setChecked({ key: checkedKey, ids: new Set() })}
          />
          {range && (
            <RangeAndPager
              text={
                range.total === 0
                  ? t('projects.files.rangeEmpty')
                  : t('projects.files.range', range)
              }
              page={page!.page}
              pageCount={pageCount(page!.pageSize, page!.total)}
              onPage={setPageNumber}
            />
          )}
          <FileTypeFilter types={page?.extensions ?? []} chosen={types} onChange={onTypes} />
        </div>
        {list.isError && (
          <p className="error-text" role="alert">
            {t('app.error')}
          </p>
        )}
        <div className="list-table-scroll">
          <table className="list-table project-files-table">
            <thead>
              <tr>
                <th scope="col" className="task-table__selection">
                  <PageCheckbox
                    ids={page?.items.map((file) => file.id) ?? []}
                    checked={checked}
                    onCheck={check}
                  />
                </th>
                {(
                  ['extension', 'name', 'size', 'uploadedBy', 'attachedTo', 'attachedAt'] as const
                ).map((column) => (
                  <th key={column} scope="col">
                    {t(`projects.files.column.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page?.items.length === 0 && (
                <tr>
                  <td colSpan={7} className="list-table__empty">
                    {t('projects.files.empty')}
                  </td>
                </tr>
              )}
              {page?.items.map((file) => (
                <FileRow
                  key={file.id}
                  file={file}
                  isChecked={checked.has(file.id)}
                  onCheck={(isChecked) => check([file.id], isChecked)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ScreenFilters>
  );
}

/** Checks or unchecks every row of the page; half-checked when only some are. */
function PageCheckbox({
  ids,
  checked,
  onCheck,
}: {
  ids: string[];
  checked: ReadonlySet<string>;
  onCheck: (ids: string[], isChecked: boolean) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const checkedCount = ids.filter((id) => checked.has(id)).length;
  useEffect(() => {
    if (input.current) input.current.indeterminate = checkedCount > 0 && checkedCount < ids.length;
  }, [checkedCount, ids.length]);
  return (
    <input
      ref={input}
      type="checkbox"
      aria-label={t('projects.files.zip.checkPage')}
      disabled={ids.length === 0}
      checked={ids.length > 0 && checkedCount === ids.length}
      onChange={(event) => onCheck(ids, event.target.checked)}
    />
  );
}

function FileRow({
  file,
  isChecked,
  onCheck,
}: {
  file: ProjectFileResponse;
  isChecked: boolean;
  onCheck: (isChecked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <tr className="list-table__row">
      <td className="task-table__selection">
        <input
          type="checkbox"
          aria-label={t('projects.files.zip.checkFile', { name: file.fileName })}
          checked={isChecked}
          onChange={(event) => onCheck(event.target.checked)}
        />
      </td>
      <td>
        <FileTag fileName={file.fileName} />
      </td>
      <td>
        <a
          className="list-table__link"
          href={`${API_BASE}/attachments/${encodeURIComponent(file.id)}/download`}
          download={file.fileName}
          aria-label={t('projects.files.download', { name: file.fileName })}
        >
          {file.fileName}
        </a>
      </td>
      <td>{formatFileSize(file.sizeBytes)}</td>
      <td>{file.uploadedBy.name}</td>
      <td>
        <Link
          to="/tasks/$number"
          params={{ number: String(file.task.number) }}
          className="list-table__link"
        >
          {file.task.title}
        </Link>
      </td>
      <td>{formatMoment(file.createdAt)}</td>
    </tr>
  );
}
