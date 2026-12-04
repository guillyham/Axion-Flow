// The project page's Anexos: every file of the project's tasks and their comments that the person
// can see (GET /projects/:id/attachments), newest first, with Buscar and pages. The name downloads
// the file; "Anexado a" opens its task.
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import { PROJECT_FILES_PAGE_SIZE, type ProjectFileResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenFilters } from '../components/ScreenFilters.js';
import { API_BASE } from '../api.js';
import { projectFilesQuery } from '../queries.js';
import { FileTag } from '../task/FileTag.js';
import { formatFileSize } from '../task/fileSize.js';
import { RangeAndPager, SearchBox } from '../lists/ListControls.js';
import { formatMoment } from '../lists/listDates.js';
import { pageCount, pageRange } from '../lists/listNumbers.js';

export function ProjectFiles({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [pageNumber, setPageNumber] = useState(1);
  const onSearch = useCallback((text: string) => {
    setSearch(text);
    setPageNumber(1);
  }, []);
  const list = useQuery(
    projectFilesQuery(projectId, { search, page: pageNumber, pageSize: PROJECT_FILES_PAGE_SIZE }),
  );
  const page = list.data;
  const range = page ? pageRange(page.page, page.pageSize, page.total) : null;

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
  ];

  return (
    <ScreenFilters fields={screenFields} onClear={() => onSearch('')}>
      <div className="project-list">
        <div className="list-toolbar">
          <QuickFilters fields={screenFields} />
          <h2 className="list-toolbar__title">{t('projects.files.title')}</h2>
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
                  <td colSpan={6} className="list-table__empty">
                    {t('projects.files.empty')}
                  </td>
                </tr>
              )}
              {page?.items.map((file) => (
                <FileRow key={file.id} file={file} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ScreenFilters>
  );
}

function FileRow({ file }: { file: ProjectFileResponse }) {
  const { t } = useTranslation();
  return (
    <tr className="list-table__row">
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
