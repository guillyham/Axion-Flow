// Webhook configuration and its delivery history stay inside the company settings modal.
// Bot responsável is a searchable select (SelectField.tsx, owner rule 2026-12-08), captioned by a
// span in a div: a <label> around it would click the field again when an option is clicked.
// Salvar waits until a bot is chosen, as the field is required.
import { WEBHOOK_EVENT_TYPES, type WebhookResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { SelectField, type SelectChoice } from '../../components/SelectField.js';
import { keys } from '../../queries.js';
import { TabState } from '../TabState.js';
import { DeliveryLog } from './DeliveryLog.js';
import { SecretNotice } from './SecretNotice.js';

export function WebhookSettings() {
  const { t } = useTranslation();
  const hooks = useQuery({
    queryKey: [...keys.integrations, 'webhooks'],
    queryFn: api.integrationWebhooks,
  });
  const [adding, setAdding] = useState(false);
  return (
    <section className="integrations-section">
      <div className="integrations-row">
        <h3>{t('integrations.webhooks')}</h3>
        <button className="button" type="button" onClick={() => setAdding(!adding)}>
          {t('integrations.addWebhook')}
        </button>
      </div>
      <p className="muted">{t('integrations.webhooksHint')}</p>
      {adding && <WebhookForm onClose={() => setAdding(false)} />}
      {!hooks.data ? (
        <TabState error={hooks.error} />
      ) : hooks.data.items.length === 0 ? (
        <p>{t('integrations.noWebhooks')}</p>
      ) : (
        hooks.data.items.map((hook) => <WebhookRow key={hook.id} hook={hook} />)
      )}
    </section>
  );
}
function WebhookRow({ hook }: { hook: WebhookResponse }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const toggle = useMutation({
    mutationFn: () => api.updateIntegrationWebhook(hook.id, { isActive: !hook.isActive }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.integrations }),
  });
  return (
    <article className="integrations-card">
      <div className="integrations-row">
        <div>
          <strong>{hook.name}</strong>
          <p className="muted">
            {hook.botName} · {t(hook.isActive ? 'integrations.active' : 'integrations.inactive')}
          </p>
          <p className="integrations-url">{hook.url}</p>
        </div>
        <div className="integrations-actions">
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setEditing(!editing)}
          >
            {t('integrations.edit')}
          </button>
          <button
            type="button"
            className="button button--ghost"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate()}
          >
            {t(hook.isActive ? 'integrations.pause' : 'integrations.resume')}
          </button>
          <button
            type="button"
            className="button button--ghost"
            aria-expanded={logOpen}
            onClick={() => setLogOpen(!logOpen)}
          >
            {t('integrations.deliveries')}
          </button>
        </div>
      </div>
      {toggle.error && <TabState error={toggle.error} />}
      {editing && <WebhookForm existing={hook} onClose={() => setEditing(false)} />}
      {logOpen && <DeliveryLog webhookId={hook.id} />}
    </article>
  );
}
function WebhookForm({ existing, onClose }: { existing?: WebhookResponse; onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const bots = useQuery({
    queryKey: [...keys.integrations, 'webhook-bots'],
    queryFn: api.integrationWebhookBots,
  });
  // The server offers only bots that see no more than this person; a webhook set up by someone
  // else may deliver as a broader one, which stays shown so the webhook can still be renamed.
  const botChoices: SelectChoice[] = [
    ...(existing && !bots.data?.items.some((bot) => bot.id === existing.botUserId)
      ? [{ value: existing.botUserId, label: existing.botName }]
      : []),
    ...(bots.data?.items ?? []).map((bot) => ({ value: bot.id, label: bot.name })),
  ];
  const [name, setName] = useState(existing?.name ?? '');
  const [url, setUrl] = useState(existing?.url ?? '');
  const [botUserId, setBot] = useState(existing?.botUserId ?? '');
  const [eventTypes, setEvents] = useState<string[]>(
    existing?.eventTypes ?? ['task.created', 'task.updated'],
  );
  const [secret, setSecret] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const body = { name, url, botUserId, eventTypes };
      // A new URL comes back with a new signing secret, shown once like at creation.
      if (existing) return (await api.updateIntegrationWebhook(existing.id, body)).signingSecret;
      return (await api.createIntegrationWebhook(body)).signingSecret;
    },
    onSuccess: (value) => {
      void client.invalidateQueries({ queryKey: keys.integrations });
      if (value) setSecret(value);
      else onClose();
    },
  });
  if (secret)
    return (
      <SecretNotice values={{ [t('integrations.signingSecret')]: secret }} onDismiss={onClose} />
    );
  return (
    <form
      className="integrations-card integrations-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <div className="integrations-form">
        <label>
          {t('integrations.webhookName')}
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={160}
            required
          />
        </label>
        <label>
          {t('integrations.url')}
          <input
            type="url"
            className="input"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            maxLength={2048}
            required
            placeholder="https://example.com/webhook"
          />
        </label>
        <div className="integrations-form__field">
          <span>{t('integrations.ownerBot')}</span>
          <SelectField
            label={t('integrations.ownerBot')}
            value={botUserId}
            placeholder={t('integrations.chooseBot')}
            choices={botChoices}
            onChange={setBot}
          />
        </div>
      </div>
      <p className="muted">
        {t(
          bots.data && botChoices.length === 0
            ? 'integrations.noBotChoice'
            : 'integrations.botChoiceHint',
        )}
      </p>
      {bots.error && <TabState error={bots.error} />}
      <fieldset className="integrations-checks">
        <legend>{t('integrations.events')}</legend>
        {WEBHOOK_EVENT_TYPES.map((type) => (
          <label className="check" key={type}>
            <input
              type="checkbox"
              checked={eventTypes.includes(type)}
              onChange={(event) =>
                setEvents(
                  event.target.checked
                    ? [...eventTypes, type]
                    : eventTypes.filter((value) => value !== type),
                )
              }
            />
            <code>{type}</code>
          </label>
        ))}
      </fieldset>
      {save.error && (
        <p className="error-text" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="integrations-actions">
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('integrations.cancel')}
        </button>
        <button
          className="button"
          disabled={save.isPending || !name.trim() || !url || !botUserId || eventTypes.length === 0}
        >
          {t('integrations.save')}
        </button>
      </div>
    </form>
  );
}
