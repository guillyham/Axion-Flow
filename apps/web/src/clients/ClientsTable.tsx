// The table of Todos os clientes: one row per client, the columns the person chose (the eye;
// a default set until they choose), every one sortable, the name a link to the client's projects, and the
// client's ⋯. An inactive client's row is dimmed. Until the clients come, the headings show over
// placeholder rows (owner request 2026-12-10).
import { clientSortKeys, type ClientSortKey, type ClientSummaryResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { PlaceholderTableRows } from '../components/LoadingPlaceholder.js';
import { ActivityCell } from '../lists/Bars.js';
import { SortableHeader, type SortState } from '../lists/SortableHeader.js';
import { isTotalColumn, TotalCell } from '../lists/TotalCell.js';
import { ClientActions } from './ClientActions.js';

/** Every column the list can show, in its order; the name always shows. */
export const CLIENT_COLUMNS = clientSortKeys;
/** The columns the eye offers: all but the name. */
export const CHOOSABLE_CLIENT_COLUMNS = CLIENT_COLUMNS.filter((column) => column !== 'name');

export function ClientsTable({
  clients,
  shown,
  sort,
  onSort,
}: {
  /** The page's clients; undefined while they come. */
  clients: readonly ClientSummaryResponse[] | undefined;
  /** The chosen columns besides the name. */
  shown: readonly ClientSortKey[];
  sort: SortState<ClientSortKey>;
  onSort: (sort: SortState<ClientSortKey>) => void;
}) {
  const { t } = useTranslation();
  const columns = CLIENT_COLUMNS.filter((column) => column === 'name' || shown.includes(column));
  return (
    <div className="list-table-scroll">
      <table className="list-table clients-table" aria-busy={clients === undefined}>
        <thead>
          <tr>
            {columns.map((column) => (
              <SortableHeader
                key={column}
                columnKey={column}
                label={t(`clients.column.${column}`)}
                current={sort}
                onSort={onSort}
                className={`clients-table__${column}`}
              />
            ))}
            <th scope="col" className="clients-table__actions">
              {t('clients.column.actions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {clients === undefined && <PlaceholderTableRows columns={columns.length + 1} />}
          {clients?.length === 0 && (
            <tr>
              <td colSpan={columns.length + 1} className="list-table__empty">
                {t('clients.empty')}
              </td>
            </tr>
          )}
          {clients?.map((client) => (
            <tr
              key={client.id}
              className="list-table__row"
              data-closed={client.isActive ? undefined : 'true'}
            >
              {columns.map((column) => (
                <td key={column}>
                  <ClientCell column={column} client={client} />
                </td>
              ))}
              <td>
                <ClientActions client={client} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ClientCell({ column, client }: { column: ClientSortKey; client: ClientSummaryResponse }) {
  const { t } = useTranslation();
  if (isTotalColumn(column)) return <TotalCell column={column} totals={client.totals} />;
  switch (column) {
    case 'code':
      return client.code ?? <span className="list-muted">{t('clients.noCode')}</span>;
    case 'name':
      return (
        <Link
          to="/clientes/$clientId"
          params={{ clientId: client.id }}
          className="list-table__link"
        >
          {client.name}
        </Link>
      );
    case 'activity':
      return <ActivityCell seconds={client.activitySeconds} byDay={client.activityByDay} />;
    case 'isActive':
      return client.isActive ? t('projects.yes') : t('projects.no');
    case 'projectCount':
      return <span className="list-number">{client.projectCount}</span>;
  }
}
