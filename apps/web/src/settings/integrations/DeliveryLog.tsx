// Delivery pages are fetched on expansion; retries reset a cycle without erasing its audit trail.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { keys } from '../../queries.js';
import { TabState } from '../TabState.js';
export function DeliveryLog({ webhookId }: { webhookId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const log = useQuery({
    queryKey: [...keys.integrations, 'deliveries', webhookId, cursor ?? 'first'],
    queryFn: () => api.webhookDeliveries(webhookId, cursor),
  });
  const retry = useMutation({
    mutationFn: (deliveryId: string) => api.retryWebhookDelivery(webhookId, deliveryId),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.integrations }),
  });
  if (!log.data) return <TabState error={log.error} />;
  return (
    <div className="integrations-log">
      {retry.error && <TabState error={retry.error} />}
      {log.data.items.length === 0 ? (
        <p>{t('integrations.noDeliveries')}</p>
      ) : (
        <div className="integrations-table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t('integrations.event')}</th>
                <th>{t('integrations.status')}</th>
                <th>{t('integrations.attempts')}</th>
                <th>{t('integrations.lastResult')}</th>
                <th>
                  <span className="sr-only">{t('integrations.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {log.data.items.map((delivery) => (
                <tr key={delivery.id}>
                  <td>
                    <code>{delivery.eventType}</code>
                    <small>{new Date(delivery.createdAt).toLocaleString('pt-BR')}</small>
                  </td>
                  <td>{t(`integrations.deliveryStatus.${delivery.status}`)}</td>
                  <td>{delivery.attempts}</td>
                  <td>
                    {delivery.lastStatusCode ?? '—'}
                    {delivery.lastError && (
                      <small>
                        {t(`integrations.deliveryError.${delivery.lastError}`, {
                          defaultValue: t('integrations.deliveryError.unknown'),
                        })}
                      </small>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button button--ghost"
                      disabled={
                        retry.isPending ||
                        delivery.status === 'queued' ||
                        delivery.status === 'sending'
                      }
                      onClick={() => retry.mutate(delivery.id)}
                    >
                      {t('integrations.retry')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="integrations-actions">
        <button
          type="button"
          className="button button--ghost"
          disabled={cursors.length === 1}
          onClick={() => setCursors(cursors.slice(0, -1))}
        >
          {t('integrations.previous')}
        </button>
        <button
          type="button"
          className="button button--ghost"
          disabled={!log.data.nextCursor}
          onClick={() => {
            if (log.data.nextCursor) setCursors([...cursors, log.data.nextCursor]);
          }}
        >
          {t('integrations.next')}
        </button>
      </div>
    </div>
  );
}
