// Dedicated switches independently expose bot credentials and webhook settings.
import { useTranslation } from 'react-i18next';
import { useCan } from '../permissions/can.js';
import { SectionHeader } from './SectionHeader.js';
import { BotSettings } from './integrations/BotSettings.js';
import { WebhookSettings } from './integrations/WebhookSettings.js';
import './integrations/integrations.css';
export function IntegrationsTab() {
  const { t } = useTranslation();
  const bots = useCan('integrations.api_tokens');
  const webhooks = useCan('integrations.webhooks');
  return (
    <div className="settings-list integrations">
      <SectionHeader title={t('settings.tabs.integrations')} help={t('integrations.hint')} />
      {bots && <BotSettings />}
      {webhooks && <WebhookSettings />}
    </div>
  );
}
